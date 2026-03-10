import { useState, useEffect } from 'react'
import Board from './components/Board'
import ShipPanel from './components/ShipPanel'
import Lobby from './components/Lobby'
import type { GameSession } from './components/Lobby'
import { SHIP_DEFINITIONS } from './store/types'
import type { PlacedShip, SelectingShip, Orientation } from './store/types'
import { computeCells, isValidPlacement, randomPlacement } from './store/placement'
import { supabase } from './lib/supabaseClient'
import type { CellState, BoardGrid } from './components/Board'

// Fazy rozgrywki
type Phase = 'lobby' | 'placement' | 'ready-waiting' | 'combat'

// Stan testu połączenia z bazą danych
type DbStatus = 'checking' | 'ok' | 'error'

// Łączna liczba pól zajmowanych przez wszystkie statki
const TOTAL_SHIP_CELLS = SHIP_DEFINITIONS.reduce((s, d) => s + d.size * d.count, 0)

// Konwertuje listę postawionych statków na siatkę BoardGrid
function placedShipsToGrid(ships: PlacedShip[]): BoardGrid {
  const grid: CellState[][] = Array.from({ length: 10 }, () => Array(10).fill('empty'))
  for (const ship of ships) {
    for (const [r, c] of ship.cells) grid[r][c] = 'ship'
  }
  return grid
}

// Pobiera planszę przeciwnika z bazy (jeśli już zapisana)
async function fetchOpponentBoard(session: GameSession): Promise<BoardGrid | null> {
  const { data } = await supabase
    .from('boards')
    .select('ships')
    .eq('game_id', session.gameId)
    .neq('player_id', session.playerId)
    .maybeSingle()

  if (!data?.ships) return null
  return placedShipsToGrid(data.ships as PlacedShip[])
}

export default function App() {
  // ── Fazy i sesja ───────────────────────────────────────────────────────
  const [phase,   setPhase]   = useState<Phase>('lobby')
  const [session, setSession] = useState<GameSession | null>(null)

  // ── Plansze ────────────────────────────────────────────────────────────
  // ownGrid    – własna plansza (widoczna graczowi jako referencja)
  // enemyGrid  – plansza przeciwnika (ukryte statki, tu gracz strzela)
  const [ownGrid,   setOwnGrid]   = useState<BoardGrid | null>(null)
  const [enemyGrid, setEnemyGrid] = useState<BoardGrid | null>(null)

  // ── Rozstawianie statków ───────────────────────────────────────────────
  const [placedShips,  setPlacedShips]  = useState<PlacedShip[]>([])
  const [selectedShip, setSelectedShip] = useState<SelectingShip | null>(null)
  const [orientation,  setOrientation]  = useState<Orientation>('horizontal')

  // ── Statystyki walki ───────────────────────────────────────────────────
  const [hits,   setHits]   = useState(0)
  const [misses, setMisses] = useState(0)

  // ── Status Supabase ────────────────────────────────────────────────────
  const [dbStatus,   setDbStatus]   = useState<DbStatus>('checking')
  const [gamesCount, setGamesCount] = useState<number | null>(null)

  useEffect(() => {
    supabase
      .from('games')
      .select('*', { count: 'exact', head: true })
      .then(({ count, error }) => {
        if (error) { console.error('Błąd Supabase:', error.message); setDbStatus('error') }
        else       { setGamesCount(count ?? 0); setDbStatus('ok') }
      })
  }, [])

  // Skrót R – obrót statku (tylko w fazie rozstawiania)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (phase === 'placement' && (e.key === 'r' || e.key === 'R'))
        setOrientation(o => o === 'horizontal' ? 'vertical' : 'horizontal')
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [phase])

  // ── Realtime: oczekiwanie na planszę przeciwnika ───────────────────────
  useEffect(() => {
    if (phase !== 'ready-waiting' || !session) return

    const channel = supabase
      .channel(`boards-ready-${session.gameId}`)
      .on(
        'postgres_changes',
        {
          event:  'INSERT',
          schema: 'public',
          table:  'boards',
          filter: `game_id=eq.${session.gameId}`,
        },
        payload => {
          // Ignoruj własną planszę – nas interesuje tylko plansza przeciwnika
          if (payload.new.player_id === session.playerId) return
          const grid = placedShipsToGrid(payload.new.ships as PlacedShip[])
          setEnemyGrid(grid)
          setPhase('combat')
        },
      )
      .subscribe()

    return () => { supabase.removeChannel(channel) }
  }, [phase, session])

  // ── Handlery lobby ─────────────────────────────────────────────────────

  function handleEnterGame(s: GameSession) {
    setSession(s)
    setPhase('placement')
  }

  // ── Handlery rozstawiania ──────────────────────────────────────────────

  function handleSelectShip(def: typeof SHIP_DEFINITIONS[number]) {
    const placed = placedShips.filter(s => s.definitionId === def.id).length
    if (placed >= def.count) return
    if (selectedShip?.definitionId === def.id) { setSelectedShip(null); return }
    setSelectedShip({ definitionId: def.id, instanceIndex: placed, size: def.size })
  }

  function handleRandomize() { setPlacedShips(randomPlacement()); setSelectedShip(null) }
  function handleReset()     { setPlacedShips([]); setSelectedShip(null) }

  async function handleReady() {
    if (!session) return

    const own = placedShipsToGrid(placedShips)
    setOwnGrid(own)
    setHits(0)
    setMisses(0)

    // Zapisz własną planszę do Supabase
    const { error: saveErr } = await supabase
      .from('boards')
      .upsert({
        game_id:   session.gameId,
        player_id: session.playerId,
        ships:     placedShips,
        ready:     true,
      })

    if (saveErr) { console.error('Błąd zapisu planszy:', saveErr.message); return }

    // Sprawdź czy gra ma drugiego gracza (tryb solo = brak player2)
    const { data: game } = await supabase
      .from('games')
      .select('player2_id')
      .eq('id', session.gameId)
      .single()

    const isSolo = !game?.player2_id

    if (isSolo) {
      // Tryb solo: losowa plansza jako "przeciwnik"
      setEnemyGrid(placedShipsToGrid(randomPlacement()))
      setPhase('combat')
      return
    }

    // Tryb multiplayer: pobierz planszę przeciwnika jeśli już zapisana
    const opponentBoard = await fetchOpponentBoard(session)
    if (opponentBoard) {
      setEnemyGrid(opponentBoard)
      setPhase('combat')
    } else {
      // Przeciwnik jeszcze nie skończył rozstawiania – czekaj przez Realtime
      setPhase('ready-waiting')
    }
  }

  function handleBackToPlacement() {
    setPhase('placement')
    setOwnGrid(null)
    setEnemyGrid(null)
    setHits(0)
    setMisses(0)
  }

  function handlePlace(row: number, col: number) {
    if (!selectedShip) return
    const cells = computeCells(row, col, selectedShip.size, orientation)
    if (!isValidPlacement(cells, placedShips)) return

    const newShip: PlacedShip = {
      definitionId: selectedShip.definitionId, instanceIndex: selectedShip.instanceIndex,
      row, col, orientation, cells,
    }
    const newPlaced = [...placedShips, newShip]
    setPlacedShips(newPlaced)

    const def = SHIP_DEFINITIONS.find(d => d.id === selectedShip.definitionId)!
    const newCount = newPlaced.filter(s => s.definitionId === def.id).length
    if (newCount < def.count) {
      setSelectedShip({ ...selectedShip, instanceIndex: newCount })
    } else {
      const nextDef = SHIP_DEFINITIONS.find(d =>
        newPlaced.filter(s => s.definitionId === d.id).length < d.count)
      setSelectedShip(nextDef
        ? { definitionId: nextDef.id, instanceIndex: newPlaced.filter(s => s.definitionId === nextDef.id).length, size: nextDef.size }
        : null)
    }
  }

  // Strzał w planszę PRZECIWNIKA – sprawdza wynik na zamrożonej siatce startowej
  function handleShot(row: number, col: number) {
    if (!enemyGrid) return
    if (enemyGrid[row][col] === 'ship') setHits(h => h + 1)
    else                                setMisses(m => m + 1)
  }

  // ── Render ─────────────────────────────────────────────────────────────

  if (phase === 'lobby') return <Lobby onEnterGame={handleEnterGame} />

  return (
    <div className="min-h-screen bg-gray-950 flex flex-col items-center justify-center gap-10 py-10">

      {/* Nagłówek */}
      <div className="flex flex-col items-center gap-2">
        <h1 className="text-5xl font-bold text-white tracking-wide">statki – Multiplayer</h1>
        <div className="flex items-center gap-3">
          <div className={`flex items-center gap-1.5 text-xs font-mono px-3 py-1 rounded-full border ${
            dbStatus === 'checking' ? 'text-gray-400 border-gray-700 bg-gray-900' :
            dbStatus === 'ok'       ? 'text-green-400 border-green-900 bg-green-950' :
                                      'text-red-400   border-red-900   bg-red-950'
          }`}>
            <span className={`w-1.5 h-1.5 rounded-full ${
              dbStatus === 'checking' ? 'bg-gray-500 animate-pulse' :
              dbStatus === 'ok'       ? 'bg-green-400' : 'bg-red-400'
            }`} />
            {dbStatus === 'checking' && 'Łączenie z bazą…'}
            {dbStatus === 'ok'       && `Supabase OK — games: ${gamesCount}`}
            {dbStatus === 'error'    && 'Błąd połączenia z Supabase'}
          </div>
          {session && (
            <div className="flex items-center gap-2 text-xs font-mono px-3 py-1 rounded-full border border-gray-700 bg-gray-900 text-gray-400">
              <span>Gracz {session.playerNumber}</span>
              <span className="text-gray-600">·</span>
              <span className="text-white font-bold">{sessionStorage.getItem('statki_nickname')}</span>
            </div>
          )}
        </div>
      </div>

      {/* ── FAZA ROZSTAWIANIA ────────────────────────────────────────── */}
      {phase === 'placement' && (
        <div className="flex gap-10 items-start">
          <ShipPanel
            placedShips={placedShips}
            selectedShip={selectedShip}
            orientation={orientation}
            onSelectShip={handleSelectShip}
            onRotate={() => setOrientation(o => o === 'horizontal' ? 'vertical' : 'horizontal')}
            onRandomize={handleRandomize}
            onReset={handleReset}
            onReady={handleReady}
          />
          <Board
            placement={{
              placedShips,
              selectedShip: selectedShip ? { size: selectedShip.size, orientation } : null,
              onPlace: handlePlace,
            }}
          />
        </div>
      )}

      {/* ── OCZEKIWANIE NA PRZECIWNIKA ────────────────────────────────── */}
      {phase === 'ready-waiting' && (
        <div className="flex flex-col items-center gap-6">
          <div className="bg-gray-900 border border-gray-700 rounded-2xl p-10 flex flex-col items-center gap-5">
            <p className="text-green-400 text-sm font-semibold">✓ Twoja plansza została zapisana</p>
            <div className="flex items-center gap-3">
              {[0, 1, 2].map(i => (
                <span key={i} className="w-3 h-3 rounded-full bg-blue-500 animate-pulse"
                  style={{ animationDelay: `${i * 200}ms` }} />
              ))}
            </div>
            <p className="text-gray-300 text-base">Czekam aż przeciwnik rozstawi statki…</p>
            <p className="text-gray-600 text-xs">Gra rozpocznie się automatycznie</p>
          </div>
          <button
            onClick={handleBackToPlacement}
            className="text-xs text-gray-600 hover:text-gray-400 transition-colors cursor-pointer"
          >
            ← Wróć do rozstawiania
          </button>
        </div>
      )}

      {/* ── FAZA WALKI ───────────────────────────────────────────────── */}
      {phase === 'combat' && enemyGrid && ownGrid && (
        <div className="flex gap-8 items-start">

          {/* Panel statystyk */}
          <div className="bg-gray-900 border border-gray-700 rounded-xl p-5 w-60 flex flex-col gap-4 select-none">
            <h2 className="text-white font-bold text-base uppercase tracking-widest text-center">
              Faza walki
            </h2>

            <div className="flex flex-col gap-1.5">
              <div className="flex justify-between text-xs text-gray-400">
                <span>Zatopione pola</span>
                <span className="font-mono text-white">{hits}/{TOTAL_SHIP_CELLS}</span>
              </div>
              <div className="h-2 bg-gray-700 rounded-full overflow-hidden">
                <div
                  className="h-full bg-red-500 rounded-full transition-all duration-300"
                  style={{ width: `${(hits / TOTAL_SHIP_CELLS) * 100}%` }}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {[
                { label: 'Trafienia', value: hits,   color: 'text-red-400' },
                { label: 'Pudła',     value: misses, color: 'text-slate-400' },
              ].map(({ label, value, color }) => (
                <div key={label} className="bg-gray-800 rounded-lg p-3 text-center border border-gray-700">
                  <div className={`text-2xl font-bold font-mono ${color}`}>{value}</div>
                  <div className="text-xs text-gray-500 mt-0.5">{label}</div>
                </div>
              ))}
            </div>

            <div className="text-center text-xs text-gray-500">
              {hits + misses > 0
                ? <>Celność: <span className="text-white font-mono">{Math.round(hits / (hits + misses) * 100)}%</span></>
                : 'Kliknij planszę przeciwnika aby strzelić'}
            </div>

            {hits === TOTAL_SHIP_CELLS && (
              <div className="text-center text-green-400 font-bold text-sm animate-pulse">
                🎉 Wszystkie statki zatopione!
              </div>
            )}

            <button
              onClick={handleBackToPlacement}
              className="mt-auto w-full py-2.5 rounded-lg text-sm font-medium
                bg-gray-700 hover:bg-gray-600 text-gray-300 border border-gray-600
                transition-colors cursor-pointer"
            >
              ← Wróć do rozstawiania
            </button>
          </div>

          {/* Plansza przeciwnika – tu gracz strzela, statki ukryte */}
          <div className="flex flex-col items-center gap-2">
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider">
              Plansza przeciwnika
            </p>
            <Board
              initialGrid={enemyGrid}
              showShips={false}
              onCellClick={handleShot}
            />
          </div>

          {/* Własna plansza – tylko podgląd, bez interakcji */}
          <div className="flex flex-col items-center gap-2">
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider">
              Twoja plansza
            </p>
            <Board
              initialGrid={ownGrid}
              showShips={true}
              readonly={true}
            />
          </div>

        </div>
      )}
    </div>
  )
}
