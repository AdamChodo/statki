import { useState, useEffect, useRef, useMemo } from 'react'
import Board from './Board'
import type { BoardGrid, CellState } from './Board'
import type { GameSession } from './Lobby'
import { SHIP_DEFINITIONS } from '../store/types'
import { supabase } from '../lib/supabaseClient'

const TOTAL_SHIP_CELLS = SHIP_DEFINITIONS.reduce((s, d) => s + d.size * d.count, 0)

interface Shot {
  row: number
  col: number
  result: 'hit' | 'miss'
  player_id: string
}

interface GameViewProps {
  session:   GameSession
  ownGrid:   BoardGrid   // własna plansza z rozstawionymi statkami
  enemyGrid: BoardGrid   // plansza przeciwnika (startowa, bez strzałów)
  onBack:    () => void
}

function applyShots(baseGrid: BoardGrid, shots: Shot[]): BoardGrid {
  const grid = baseGrid.map(r => [...r]) as BoardGrid
  for (const s of shots) grid[s.row][s.col] = s.result as CellState
  return grid
}

export default function GameView({ session, ownGrid, enemyGrid, onBack }: GameViewProps) {
  const { gameId, playerId, playerNumber } = session

  // Jeden zbiorczy stan strzałów – zarówno moje, jak i przeciwnika
  // Dedulikacja via seenShots zapobiega podwójnemu dodaniu
  // (history fetch + Realtime mogą przynieść ten sam strzał)
  const [shots, setShots]               = useState<Shot[]>([])
  const seenShots                        = useRef(new Set<string>())

  const [opponentNickname, setOpponentNickname] = useState('')
  const [currentTurn,      setCurrentTurn]      = useState<string | null>(null)
  const [gameResult,       setGameResult]       = useState<'won' | 'lost' | null>(null)

  const opponentIdRef = useRef<string | null>(null)

  // Strzały podzielone na moje i przeciwnika (computed z shots)
  const myShots    = useMemo(() => shots.filter(s => s.player_id === playerId),  [shots, playerId])
  const theirShots = useMemo(() => shots.filter(s => s.player_id !== playerId),  [shots, playerId])

  // ── Pomocnik: dodaj strzał z dedulikacją ─────────────────────────────────
  function addShot(s: Shot) {
    const key = `${s.player_id}:${s.row}:${s.col}`
    if (seenShots.current.has(key)) return
    seenShots.current.add(key)
    setShots(prev => [...prev, s])
  }

  // ── Realtime: nowe strzały ────────────────────────────────────────────────
  // Subskrypcja startuje NATYCHMIAST – nie czeka na zakończenie init(),
  // żeby nie przegapić strzałów które nadejdą w trakcie ładowania historii.
  // Dedulikacja w addShot chroni przed podwójnym dodaniem (Realtime + history).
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

  // ── Realtime: zmiany tury ─────────────────────────────────────────────────
  useEffect(() => {
    const ch = supabase
      .channel(`turn-${gameId}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'games', filter: `id=eq.${gameId}` },
        payload => { setCurrentTurn(payload.new.current_turn) },
      )
      .subscribe()

    return () => { supabase.removeChannel(ch) }
  }, [gameId])

  // ── Inicjalizacja: załaduj dane gry i historię strzałów ──────────────────
  useEffect(() => {
    async function init() {
      const { data: game } = await supabase
        .from('games')
        .select('current_turn, player1_id, player2_id')
        .eq('id', gameId)
        .single()

      if (!game) return

      const opponentId = playerNumber === 1 ? game.player2_id : game.player1_id
      opponentIdRef.current = opponentId
      setCurrentTurn(game.current_turn)

      if (opponentId) {
        const { data: opp } = await supabase
          .from('players').select('nickname').eq('id', opponentId).single()
        if (opp) setOpponentNickname(opp.nickname)
      }

      // Załaduj historię strzałów – addShot zdeduplikuje z tym co już
      // dotarło przez Realtime podczas tego await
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

  // ── Wykrywanie wyniku gry ─────────────────────────────────────────────────
  useEffect(() => {
    if (gameResult) return
    const myHits    = myShots.filter(s => s.result === 'hit').length
    const theirHits = theirShots.filter(s => s.result === 'hit').length
    if (myHits    >= TOTAL_SHIP_CELLS) setGameResult('won')
    if (theirHits >= TOTAL_SHIP_CELLS) setGameResult('lost')
  }, [myShots, theirShots, gameResult])

  // ── Strzał w planszę przeciwnika ─────────────────────────────────────────
  async function handleShot(row: number, col: number) {
    if (currentTurn !== playerId) return
    if (gameResult) return
    if (myShots.some(s => s.row === row && s.col === col)) return

    const result: 'hit' | 'miss' = enemyGrid[row][col] === 'ship' ? 'hit' : 'miss'

    // Natychmiastowa aktualizacja tury zapobiega wielokrotnemu kliknięciu
    // zanim odpowiedź z bazy dotrze przez Realtime
    setCurrentTurn(opponentIdRef.current)

    // Dodaj lokalnie (Realtime doda ten sam strzał – dedulikacja go odrzuci)
    addShot({ row, col, result, player_id: playerId })

    // Zapisz do bazy – wyzwoli Realtime u przeciwnika
    await supabase.from('shots').insert({ game_id: gameId, player_id: playerId, row, col, result })

    // Przekaż turę (nie przekazuj jeśli to był wygrywający strzał)
    const newMyHits = myShots.filter(s => s.result === 'hit').length + (result === 'hit' ? 1 : 0)
    if (newMyHits < TOTAL_SHIP_CELLS && opponentIdRef.current) {
      await supabase
        .from('games')
        .update({ current_turn: opponentIdRef.current })
        .eq('id', gameId)
    }
  }

  // ── Siatki do renderowania ────────────────────────────────────────────────

  const enemyDisplayGrid = useMemo(() => applyShots(enemyGrid, myShots),    [enemyGrid, myShots])
  const ownDisplayGrid   = useMemo(() => applyShots(ownGrid,   theirShots), [ownGrid, theirShots])

  const isMyTurn    = currentTurn === playerId
  const myHitCount  = myShots.filter(s => s.result === 'hit').length
  const myMissCount = myShots.filter(s => s.result === 'miss').length

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col items-center gap-6">

      {/* Wskaźnik tury */}
      <div className={`px-6 py-3 rounded-xl border text-sm font-bold tracking-wide transition-all ${
        gameResult
          ? gameResult === 'won'
            ? 'bg-green-950 border-green-700 text-green-300'
            : 'bg-red-950 border-red-700 text-red-300'
          : isMyTurn
            ? 'bg-green-950 border-green-700 text-green-300 animate-pulse'
            : 'bg-gray-900 border-gray-700 text-gray-400'
      }`}>
        {gameResult === 'won'  && '🏆 Wygrałeś! Wszystkie statki przeciwnika zatopione!'}
        {gameResult === 'lost' && '💀 Przegrałeś! Twoje statki zostały zatopione.'}
        {!gameResult && isMyTurn  && '🎯 Twoja tura — kliknij planszę przeciwnika'}
        {!gameResult && !isMyTurn && `⏳ Tura: ${opponentNickname || 'Przeciwnik'}`}
      </div>

      <div className="flex gap-8 items-start">

        {/* Panel statystyk */}
        <div className="bg-gray-900 border border-gray-700 rounded-xl p-5 w-56 flex flex-col gap-4 select-none">
          <h2 className="text-white font-bold text-sm uppercase tracking-widest text-center">
            Statystyki
          </h2>

          <div className="flex flex-col gap-1.5">
            <div className="flex justify-between text-xs text-gray-400">
              <span>Zatopione</span>
              <span className="font-mono text-white">{myHitCount}/{TOTAL_SHIP_CELLS}</span>
            </div>
            <div className="h-2 bg-gray-700 rounded-full overflow-hidden">
              <div
                className="h-full bg-red-500 rounded-full transition-all duration-300"
                style={{ width: `${(myHitCount / TOTAL_SHIP_CELLS) * 100}%` }}
              />
            </div>
          </div>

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

          <button
            onClick={onBack}
            className="mt-auto w-full py-2.5 rounded-lg text-sm font-medium
              bg-gray-700 hover:bg-gray-600 text-gray-300 border border-gray-600
              transition-colors cursor-pointer"
          >
            ← Wróć
          </button>
        </div>

        {/* Plansza przeciwnika – remontuje się gdy lista moich strzałów rośnie */}
        <div className="flex flex-col items-center gap-2">
          <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider">
            Plansza przeciwnika
          </p>
          <Board
            key={myShots.length}
            initialGrid={enemyDisplayGrid}
            showShips={false}
            readonly={!isMyTurn || !!gameResult}
            onCellClick={handleShot}
          />
        </div>

        {/* Własna plansza – remontuje się gdy przeciwnik strzela (Realtime) */}
        <div className="flex flex-col items-center gap-2">
          <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider">
            Twoja plansza
          </p>
          <Board
            key={theirShots.length}
            initialGrid={ownDisplayGrid}
            showShips={true}
            readonly={true}
          />
        </div>

      </div>
    </div>
  )
}
