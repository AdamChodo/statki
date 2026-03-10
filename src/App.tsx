import { useState, useEffect } from 'react'
import Board from './components/Board'
import ShipPanel from './components/ShipPanel'
import { SHIP_DEFINITIONS } from './store/types'
import type { PlacedShip, SelectingShip, Orientation } from './store/types'
import { computeCells, isValidPlacement, randomPlacement } from './store/placement'
import { supabase } from './lib/supabaseClient'

// Stan testu połączenia z bazą danych
type DbStatus = 'checking' | 'ok' | 'error'

export default function App() {
  const [placedShips,  setPlacedShips]  = useState<PlacedShip[]>([])
  const [selectedShip, setSelectedShip] = useState<SelectingShip | null>(null)
  const [dbStatus,     setDbStatus]     = useState<DbStatus>('checking')
  const [gamesCount,   setGamesCount]   = useState<number | null>(null)
  const [orientation,  setOrientation]  = useState<Orientation>('horizontal')

  // Test połączenia z Supabase – odczyt liczby rekordów w tabeli games
  useEffect(() => {
    supabase
      .from('games')
      .select('*', { count: 'exact', head: true })
      .then(({ count, error }) => {
        if (error) {
          console.error('Błąd połączenia z Supabase:', error.message)
          setDbStatus('error')
        } else {
          console.log(`Supabase OK – rekordów w games: ${count}`)
          setGamesCount(count ?? 0)
          setDbStatus('ok')
        }
      })
  }, [])

  // Skrót klawiszowy R – obrót statku
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'r' || e.key === 'R') {
        setOrientation(o => o === 'horizontal' ? 'vertical' : 'horizontal')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // Zaznaczenie statku do postawienia lub odznaczenie kliknięciem ponownym
  function handleSelectShip(def: typeof SHIP_DEFINITIONS[number]) {
    const placed = placedShips.filter(s => s.definitionId === def.id).length
    if (placed >= def.count) return

    if (selectedShip?.definitionId === def.id) {
      setSelectedShip(null)
      return
    }
    setSelectedShip({ definitionId: def.id, instanceIndex: placed, size: def.size })
  }

  // Losowe rozmieszczenie wszystkich statków naraz
  function handleRandomize() {
    setPlacedShips(randomPlacement())
    setSelectedShip(null)
  }

  // Reset planszy – usuwa wszystkie postawione statki
  function handleReset() {
    setPlacedShips([])
    setSelectedShip(null)
  }

  // Gracz potwierdza gotowość do gry
  function handleReady() {
    // TODO: przejście do fazy walki (Etap 1)
    console.log('Gracz gotowy. Rozmieszczenie:', placedShips)
  }

  // Postawienie statku na wybranym polu planszy
  function handlePlace(row: number, col: number) {
    if (!selectedShip) return

    const cells = computeCells(row, col, selectedShip.size, orientation)
    if (!isValidPlacement(cells, placedShips)) return

    const newShip: PlacedShip = {
      definitionId:  selectedShip.definitionId,
      instanceIndex: selectedShip.instanceIndex,
      row, col, orientation, cells,
    }

    const newPlaced = [...placedShips, newShip]
    setPlacedShips(newPlaced)

    // Automatyczne przejście do następnego statku do postawienia
    const def = SHIP_DEFINITIONS.find(d => d.id === selectedShip.definitionId)!
    const newCount = newPlaced.filter(s => s.definitionId === def.id).length

    if (newCount < def.count) {
      // Kolejna instancja tego samego typu
      setSelectedShip({ ...selectedShip, instanceIndex: newCount })
    } else {
      // Szukamy pierwszego niepełnego typu statku
      const nextDef = SHIP_DEFINITIONS.find(d =>
        newPlaced.filter(s => s.definitionId === d.id).length < d.count,
      )
      setSelectedShip(nextDef
        ? {
            definitionId:  nextDef.id,
            instanceIndex: newPlaced.filter(s => s.definitionId === nextDef.id).length,
            size:          nextDef.size,
          }
        : null,
      )
    }
  }

  return (
    <div className="min-h-screen bg-gray-950 flex flex-col items-center justify-center gap-10">
      <div className="flex flex-col items-center gap-2">
        <h1 className="text-5xl font-bold text-white tracking-wide">
          statki – Multiplayer
        </h1>

        {/* Wskaźnik stanu połączenia z bazą danych */}
        <div className={`flex items-center gap-1.5 text-xs font-mono px-3 py-1 rounded-full border ${
          dbStatus === 'checking' ? 'text-gray-400 border-gray-700 bg-gray-900' :
          dbStatus === 'ok'       ? 'text-green-400 border-green-900 bg-green-950' :
                                    'text-red-400 border-red-900 bg-red-950'
        }`}>
          <span className={`w-1.5 h-1.5 rounded-full ${
            dbStatus === 'checking' ? 'bg-gray-500 animate-pulse' :
            dbStatus === 'ok'       ? 'bg-green-400' : 'bg-red-400'
          }`} />
          {dbStatus === 'checking' && 'Łączenie z bazą…'}
          {dbStatus === 'ok'       && `Supabase OK — games: ${gamesCount} rekordów`}
          {dbStatus === 'error'    && 'Błąd połączenia z Supabase'}
        </div>
      </div>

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
    </div>
  )
}
