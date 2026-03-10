import { useState, useEffect, useRef, useMemo } from 'react'
import Board from './Board'
import type { BoardGrid, CellState } from './Board'
import type { GameSession } from './Lobby'
import { SHIP_DEFINITIONS } from '../store/types'
import type { PlacedShip } from '../store/types'
import { supabase } from '../lib/supabaseClient'

const TOTAL_SHIP_CELLS = SHIP_DEFINITIONS.reduce((s, d) => s + d.size * d.count, 0)

interface Shot {
  row: number
  col: number
  result: 'hit' | 'miss'
  player_id: string
}

interface SunkToast {
  id: number
  message: string
  type: 'enemy' | 'own'
}

interface GameViewProps {
  session:      GameSession
  ownGrid:      BoardGrid
  enemyGrid:    BoardGrid
  onBack:       () => void
  onPlayAgain:  () => void
}

function applyShots(baseGrid: BoardGrid, shots: Shot[]): BoardGrid {
  const grid = baseGrid.map(r => [...r]) as BoardGrid
  for (const s of shots) grid[s.row][s.col] = s.result as CellState
  return grid
}

// Zwraca statki, które zostały w całości trafione (wszystkie komórki w zbiorze trafień)
function computeSunkShips(ships: PlacedShip[], hitShots: Shot[]): PlacedShip[] {
  const hitCells = new Set(hitShots.map(s => `${s.row}-${s.col}`))
  return ships.filter(ship => ship.cells.every(([r, c]) => hitCells.has(`${r}-${c}`)))
}

// Nakłada 'sunk' na siatkę dla podanych statków
function markSunkCells(grid: BoardGrid, sunkShips: PlacedShip[]): BoardGrid {
  const result = grid.map(r => [...r]) as BoardGrid
  for (const ship of sunkShips) {
    for (const [r, c] of ship.cells) result[r][c] = 'sunk'
  }
  return result
}

export default function GameView({ session, ownGrid, enemyGrid, onBack, onPlayAgain }: GameViewProps) {
  const { gameId, playerId, playerNumber } = session

  // Jeden zbiorczy stan strzałów – dedulikacja via seenShots
  const [shots, setShots]                   = useState<Shot[]>([])
  const seenShots                            = useRef(new Set<string>())

  // Układy statków pobrane z bazy
  const [ownShips,   setOwnShips]   = useState<PlacedShip[]>([])
  const [enemyShips, setEnemyShips] = useState<PlacedShip[]>([])

  const [opponentNickname, setOpponentNickname] = useState('')
  const [currentTurn,      setCurrentTurn]      = useState<string | null>(null)
  const [gameResult,       setGameResult]       = useState<'won' | 'lost' | null>(null)

  // Kolejka powiadomień o zatopieniu
  const [toasts,   setToasts]   = useState<SunkToast[]>([])
  const toastIdRef              = useRef(0)

  // Timer tury – 15 sekund; timerResetKey rośnie przy każdym strzale
  // (isMyTurn może nie zmienić się przy trafieniu, więc sam nie wystarczy)
  const TURN_SECONDS            = 15
  const [timeLeft,      setTimeLeft]      = useState(TURN_SECONDS)
  const [timerResetKey, setTimerResetKey] = useState(0)

  const opponentIdRef = useRef<string | null>(null)

  // isMyTurn musi być zadeklarowane PRZED hookami które go używają (useEffect timera)
  // – const nie jest hoistowane, użycie przed deklaracją rzuca ReferenceError
  const isMyTurn = currentTurn === playerId

  // ── Computed ──────────────────────────────────────────────────────────────

  const myShots    = useMemo(() => shots.filter(s => s.player_id === playerId),  [shots, playerId])
  const theirShots = useMemo(() => shots.filter(s => s.player_id !== playerId),  [shots, playerId])

  // Statki zatopione przeze mnie (na planszy przeciwnika)
  const sunkEnemyShips = useMemo(
    () => computeSunkShips(enemyShips, myShots.filter(s => s.result === 'hit')),
    [enemyShips, myShots],
  )
  // Moje statki zatopione przez przeciwnika
  const sunkOwnShips = useMemo(
    () => computeSunkShips(ownShips, theirShots.filter(s => s.result === 'hit')),
    [ownShips, theirShots],
  )

  // ── Pomocniki ─────────────────────────────────────────────────────────────

  function addShot(s: Shot) {
    const key = `${s.player_id}:${s.row}:${s.col}`
    if (seenShots.current.has(key)) return
    seenShots.current.add(key)
    setShots(prev => [...prev, s])
  }

  function showToast(message: string, type: 'enemy' | 'own') {
    const id = ++toastIdRef.current
    setToasts(prev => [...prev, { id, message, type }])
    setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), 3500)
  }

  // ── Timer tury ───────────────────────────────────────────────────────────
  // Efekt odpala się gdy zmienia się: czyja tura, wynik gry lub timerResetKey
  // (timerResetKey rośnie przy każdym strzale – resetuje timer po trafieniu
  //  gdy isMyTurn pozostaje true i efekt normalnie by nie odpalił ponownie)
  useEffect(() => {
    setTimeLeft(TURN_SECONDS)
    if (!isMyTurn || gameResult) return

    const interval = setInterval(() => {
      setTimeLeft(prev => {
        if (prev <= 1) {
          clearInterval(interval)
          handleTimeOut()
          return 0
        }
        return prev - 1
      })
    }, 1000)

    return () => clearInterval(interval)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMyTurn, gameResult, timerResetKey])

  // Czas minął – przekaż turę bez strzału
  async function handleTimeOut() {
    if (!opponentIdRef.current || gameResult) return
    setCurrentTurn(opponentIdRef.current)
    setTimerResetKey(k => k + 1)
    await supabase
      .from('games')
      .update({ current_turn: opponentIdRef.current })
      .eq('id', gameId)
  }

  // ── Realtime: nowe strzały (natychmiastowa subskrypcja, bez czekania na init) ──
  useEffect(() => {
    const ch = supabase
      .channel(`shots-${gameId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'shots', filter: `game_id=eq.${gameId}` },
        payload => {
          const raw = payload.new as Shot & { game_id: string }
          addShot({ row: raw.row, col: raw.col, result: raw.result, player_id: raw.player_id })
        },
      )
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId])

  // ── Realtime: zmiany tury, końca gry i rematchu ──────────────────────────
  useEffect(() => {
    const ch = supabase
      .channel(`turn-${gameId}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'games', filter: `id=eq.${gameId}` },
        payload => {
          if (payload.new.status === 'finished') {
            setGameResult(payload.new.winner_id === playerId ? 'won' : 'lost')
            setCurrentTurn(null)
          } else if (payload.new.status === 'rematch') {
            // Przeciwnik zainicjował rematch – zresetuj lokalny stan i wróć do rozstawiania
            onPlayAgain()
          } else {
            setCurrentTurn(payload.new.current_turn)
          }
        },
      )
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [gameId, playerId])

  // ── Inicjalizacja ─────────────────────────────────────────────────────────
  useEffect(() => {
    async function init() {
      // Dane gry
      const { data: game } = await supabase
        .from('games')
        .select('current_turn, player1_id, player2_id, status, winner_id')
        .eq('id', gameId)
        .single()
      if (!game) return

      const opponentId = playerNumber === 1 ? game.player2_id : game.player1_id
      opponentIdRef.current = opponentId
      setCurrentTurn(game.current_turn)

      // Odtwarzanie stanu po ponownym połączeniu – gra może być już zakończona
      if (game.status === 'finished') {
        setGameResult(game.winner_id === playerId ? 'won' : 'lost')
      }

      // Pseudonim przeciwnika
      if (opponentId) {
        const { data: opp } = await supabase
          .from('players').select('nickname').eq('id', opponentId).single()
        if (opp) setOpponentNickname(opp.nickname)
      }

      // Układy statków obu graczy z tabeli boards
      const { data: boards } = await supabase
        .from('boards')
        .select('player_id, ships')
        .eq('game_id', gameId)

      if (boards) {
        for (const board of boards) {
          if (board.player_id === playerId) {
            setOwnShips(board.ships as PlacedShip[])
          } else {
            setEnemyShips(board.ships as PlacedShip[])
          }
        }
      }

      // Historia strzałów
      const { data: history } = await supabase
        .from('shots')
        .select('row, col, result, player_id')
        .eq('game_id', gameId)
        .order('created_at', { ascending: true })

      if (history) {
        for (const s of history) {
          addShot({ row: s.row, col: s.col, result: s.result as 'hit' | 'miss', player_id: s.player_id })
        }
      }
    }
    init()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId, playerId, playerNumber])

  // ── Wykrywanie wygranej/przegranej ────────────────────────────────────────
  // Wynik jest sterowany przez bazę (handleShot + Realtime games UPDATE).
  // Ten useEffect to fallback na wypadek gdyby Realtime nie dotarł do przegranego.
  useEffect(() => {
    if (gameResult) return
    const theirHits = theirShots.filter(s => s.result === 'hit').length
    if (theirHits >= TOTAL_SHIP_CELLS) setGameResult('lost')
  }, [theirShots, gameResult])

  // ── Toast: nowo zatopiony statek przeciwnika ──────────────────────────────
  const prevSunkEnemyCount = useRef(0)
  useEffect(() => {
    if (sunkEnemyShips.length > prevSunkEnemyCount.current) {
      const newest = sunkEnemyShips[sunkEnemyShips.length - 1]
      const def    = SHIP_DEFINITIONS.find(d => d.id === newest.definitionId)
      showToast(`⚓ Zatopiony! ${def?.name ?? 'Statek'}`, 'enemy')
    }
    prevSunkEnemyCount.current = sunkEnemyShips.length
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sunkEnemyShips.length])

  // ── Toast: mój statek zatopiony przez przeciwnika ─────────────────────────
  const prevSunkOwnCount = useRef(0)
  useEffect(() => {
    if (sunkOwnShips.length > prevSunkOwnCount.current) {
      const newest = sunkOwnShips[sunkOwnShips.length - 1]
      const def    = SHIP_DEFINITIONS.find(d => d.id === newest.definitionId)
      showToast(`💥 Twój ${def?.name ?? 'statek'} zatopiony!`, 'own')
    }
    prevSunkOwnCount.current = sunkOwnShips.length
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sunkOwnShips.length])

  // ── Rematch ───────────────────────────────────────────────────────────────
  async function handleRematch() {
    const isSolo = !opponentIdRef.current
    if (!isSolo) {
      // Multiplayer: wyczyść dane gry i zasygnalizuj rematch przez Realtime
      await supabase.from('shots').delete().eq('game_id', gameId)
      await supabase.from('boards').delete().eq('game_id', gameId)
      await supabase.from('games').update({
        status:       'rematch',
        winner_id:    null,
        current_turn: null,
      }).eq('id', gameId)
    }
    // Lokalny reset – onPlayAgain() wykona też drugi gracz po odebraniu Realtime
    onPlayAgain()
  }

  // ── Strzał w planszę przeciwnika ─────────────────────────────────────────
  async function handleShot(row: number, col: number) {
    if (currentTurn !== playerId) return
    if (gameResult) return
    if (myShots.some(s => s.row === row && s.col === col)) return

    const result: 'hit' | 'miss' = enemyGrid[row][col] === 'ship' ? 'hit' : 'miss'

    // Trafienie = gracz zachowuje turę; pudło = tura przechodzi na przeciwnika
    const nextTurn = result === 'hit' ? playerId : opponentIdRef.current
    setCurrentTurn(nextTurn)
    setTimerResetKey(k => k + 1)   // zawsze resetuj timer po strzale
    addShot({ row, col, result, player_id: playerId })

    await supabase.from('shots').insert({ game_id: gameId, player_id: playerId, row, col, result })

    const newMyHits = myShots.filter(s => s.result === 'hit').length + (result === 'hit' ? 1 : 0)

    if (newMyHits >= TOTAL_SHIP_CELLS) {
      // Wygrywający strzał – zaktualizuj status gry w bazie
      // Realtime games UPDATE powiadomi przegranego o końcu gry
      setGameResult('won')
      await supabase
        .from('games')
        .update({ status: 'finished', winner_id: playerId, current_turn: null })
        .eq('id', gameId)
    } else {
      // Trafienie: zostaje ta sama tura; pudło: przekaż turę przeciwnikowi
      await supabase
        .from('games')
        .update({ current_turn: nextTurn })
        .eq('id', gameId)
    }
  }

  // ── Siatki do renderowania ────────────────────────────────────────────────

  const enemyDisplayGrid = useMemo(() => {
    const grid = applyShots(enemyGrid, myShots)
    return markSunkCells(grid, sunkEnemyShips)
  }, [enemyGrid, myShots, sunkEnemyShips])

  const ownDisplayGrid = useMemo(() => {
    const grid = applyShots(ownGrid, theirShots)
    return markSunkCells(grid, sunkOwnShips)
  }, [ownGrid, theirShots, sunkOwnShips])


  const myHitCount  = myShots.filter(s => s.result === 'hit').length
  const myMissCount = myShots.filter(s => s.result === 'miss').length

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col items-center gap-4 relative w-full">

      {/* Powiadomienia o zatopieniu – stos w prawym górnym rogu */}
      <div className="fixed top-4 right-4 flex flex-col gap-2 z-50 pointer-events-none max-w-[calc(100vw-2rem)]">
        {toasts.map(toast => (
          <div
            key={toast.id}
            className={`px-3 py-2 rounded-xl border text-xs sm:text-sm font-bold shadow-lg animate-fade-in-down ${
              toast.type === 'enemy'
                ? 'bg-orange-950 border-orange-700 text-orange-200'
                : 'bg-red-950 border-red-800 text-red-200'
            }`}
          >
            {toast.message}
          </div>
        ))}
      </div>

      {/* Wskaźnik tury + timer */}
      <div className="flex items-center gap-3 w-full max-w-xs sm:max-w-none justify-center">
        <div className={`px-3 sm:px-6 py-2 sm:py-3 rounded-xl border text-xs sm:text-sm font-bold tracking-wide transition-all text-center ${
          gameResult
            ? gameResult === 'won'
              ? 'bg-green-950 border-green-700 text-green-300'
              : 'bg-red-950 border-red-700 text-red-300'
            : isMyTurn
              ? 'bg-green-950 border-green-700 text-green-300 animate-pulse'
              : 'bg-gray-900 border-gray-700 text-gray-400'
        }`}>
          {gameResult === 'won'  && '🏆 Wygrałeś!'}
          {gameResult === 'lost' && '💀 Przegrałeś!'}
          {!gameResult && isMyTurn  && '🎯 Twoja tura'}
          {!gameResult && !isMyTurn && `⏳ ${opponentNickname || 'Przeciwnik'}`}
        </div>

        {/* Kółkowy timer – widoczny tylko podczas aktywnej tury */}
        {!gameResult && (
          <div className="relative w-10 h-10 sm:w-12 sm:h-12 flex-shrink-0">
            <svg width="100%" height="100%" viewBox="0 0 48 48" className="-rotate-90">
              <circle cx="24" cy="24" r="20" fill="none" stroke="#374151" strokeWidth="4" />
              <circle
                cx="24" cy="24" r="20"
                fill="none"
                strokeWidth="4"
                strokeLinecap="round"
                strokeDasharray={`${2 * Math.PI * 20}`}
                strokeDashoffset={`${2 * Math.PI * 20 * (1 - timeLeft / TURN_SECONDS)}`}
                className={`transition-all duration-700 ${
                  isMyTurn
                    ? timeLeft <= 5 ? 'stroke-red-500' : 'stroke-green-500'
                    : 'stroke-gray-600'
                }`}
              />
            </svg>
            <span className={`absolute inset-0 flex items-center justify-center text-xs sm:text-sm font-bold font-mono ${
              isMyTurn
                ? timeLeft <= 5 ? 'text-red-400' : 'text-white'
                : 'text-gray-500'
            }`}>
              {timeLeft}
            </span>
          </div>
        )}
      </div>

      {/* Plansze + panel – pionowo na mobile, poziomo na xl */}
      <div className="flex flex-col xl:flex-row gap-4 xl:gap-8 items-center xl:items-start w-full">

        {/* Panel statystyk – poziomy pasek na mobile, pionowy panel na xl */}
        <div className="bg-gray-900 border border-gray-700 rounded-xl p-3 xl:p-5 w-full xl:w-56 select-none">

          {/* Mobile: układ poziomy (grid 2 kolumny) */}
          <div className="flex xl:hidden items-center gap-3">
            <div className="flex items-center gap-3 flex-1">
              <div className="bg-gray-800 rounded-lg px-3 py-1.5 text-center border border-gray-700 flex-1">
                <div className="text-lg font-bold font-mono text-red-400">{myHitCount}</div>
                <div className="text-xs text-gray-500">Trafienia</div>
              </div>
              <div className="bg-gray-800 rounded-lg px-3 py-1.5 text-center border border-gray-700 flex-1">
                <div className="text-lg font-bold font-mono text-slate-400">{myMissCount}</div>
                <div className="text-xs text-gray-500">Pudła</div>
              </div>
              {myHitCount + myMissCount > 0 && (
                <div className="text-center text-xs text-gray-500 flex-1">
                  <div className="text-white font-mono text-lg font-bold">
                    {Math.round(myHitCount / (myHitCount + myMissCount) * 100)}%
                  </div>
                  <div>Celność</div>
                </div>
              )}
            </div>
            <div className="flex flex-col gap-2">
              {gameResult && (
                <button
                  onClick={handleRematch}
                  className="py-2 px-3 rounded-lg text-xs font-bold
                    bg-green-700 hover:bg-green-600 text-white border border-green-500
                    transition-colors cursor-pointer whitespace-nowrap"
                >
                  🔄 Zagraj jeszcze raz
                </button>
              )}
              <button
                onClick={onBack}
                className="py-2 px-3 rounded-lg text-xs font-medium
                  bg-gray-700 hover:bg-gray-600 text-gray-300 border border-gray-600
                  transition-colors cursor-pointer whitespace-nowrap"
              >
                ← Wróć
              </button>
            </div>
          </div>

          {/* Desktop xl: układ pionowy */}
          <div className="hidden xl:flex flex-col gap-4">
            <h2 className="text-white font-bold text-sm uppercase tracking-widest text-center">
              Statystyki
            </h2>

            <div className="flex flex-col gap-1.5">
              <div className="flex justify-between text-xs text-gray-400">
                <span>Zatopione pola</span>
                <span className="font-mono text-white">{myHitCount}/{TOTAL_SHIP_CELLS}</span>
              </div>
              <div className="h-2 bg-gray-700 rounded-full overflow-hidden">
                <div
                  className="h-full bg-red-500 rounded-full transition-all duration-300"
                  style={{ width: `${(myHitCount / TOTAL_SHIP_CELLS) * 100}%` }}
                />
              </div>
            </div>

            {sunkEnemyShips.length > 0 && (
              <div className="flex flex-col gap-1">
                <p className="text-xs text-gray-500 uppercase tracking-wider">Zatopione</p>
                {sunkEnemyShips.map(ship => {
                  const def = SHIP_DEFINITIONS.find(d => d.id === ship.definitionId)
                  return (
                    <div key={`${ship.definitionId}-${ship.instanceIndex}`}
                      className="flex items-center gap-2 text-xs text-orange-300">
                      <span>⚓</span>
                      <span>{def?.name ?? ship.definitionId}</span>
                    </div>
                  )
                })}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              {[
                { label: 'Trafienia', value: myHitCount,  color: 'text-red-400'   },
                { label: 'Pudła',     value: myMissCount, color: 'text-slate-400' },
              ].map(({ label, value, color }) => (
                <div key={label} className="bg-gray-800 rounded-lg p-3 text-center border border-gray-700">
                  <div className={`text-2xl font-bold font-mono ${color}`}>{value}</div>
                  <div className="text-xs text-gray-500 mt-0.5">{label}</div>
                </div>
              ))}
            </div>

            {myHitCount + myMissCount > 0 && (
              <div className="text-center text-xs text-gray-500">
                Celność: <span className="text-white font-mono">
                  {Math.round(myHitCount / (myHitCount + myMissCount) * 100)}%
                </span>
              </div>
            )}

            {gameResult && (
              <button
                onClick={handleRematch}
                className="w-full py-2.5 rounded-lg text-sm font-bold
                  bg-green-700 hover:bg-green-600 text-white border border-green-500
                  transition-colors cursor-pointer"
              >
                🔄 Zagraj jeszcze raz
              </button>
            )}
            <button
              onClick={onBack}
              className="mt-auto w-full py-2.5 rounded-lg text-sm font-medium
                bg-gray-700 hover:bg-gray-600 text-gray-300 border border-gray-600
                transition-colors cursor-pointer"
            >
              ← Wróć
            </button>
          </div>
        </div>

        {/* Plansze – obok siebie na sm+, jedna pod drugą na xs */}
        <div className="flex flex-col sm:flex-row gap-4 sm:gap-6 items-center sm:items-start justify-center w-full">

          {/* Plansza przeciwnika */}
          <div className="flex flex-col items-center gap-2">
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider">
              Plansza przeciwnika
            </p>
            <div className="overflow-x-auto">
              <Board
                key={myShots.length}
                initialGrid={enemyDisplayGrid}
                showShips={false}
                readonly={!isMyTurn || !!gameResult}
                onCellClick={handleShot}
              />
            </div>
          </div>

          {/* Własna plansza */}
          <div className="flex flex-col items-center gap-2">
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider">
              Twoja plansza
            </p>
            <div className="overflow-x-auto">
              <Board
                key={theirShots.length}
                initialGrid={ownDisplayGrid}
                showShips={true}
                readonly={true}
              />
            </div>
          </div>

        </div>
      </div>
    </div>
  )
}
