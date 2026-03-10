import { useState, useMemo, useCallback } from 'react'
import type { PlacedShip, Orientation } from '../store/types'
import { computeCells, isValidPlacement, computeExclusionZone } from '../store/placement'

// Możliwe stany pojedynczego pola w trybie walki
// 'sunk' – pole należące do całkowicie zatopionego statku
export type CellState = 'empty' | 'ship' | 'hit' | 'miss' | 'sunk'
export type BoardGrid  = CellState[][]

const ROW_LABELS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']
const COL_LABELS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']

// Czas trwania animacji wybuchu w ms
const EXPLOSION_MS = 600

// ─── Kolory trybu walki ────────────────────────────────────────────────────
const COMBAT_COLOR: Record<CellState, string> = {
  empty: 'bg-blue-500',
  ship:  'bg-gray-500',
  hit:   'bg-red-600',
  miss:  'bg-slate-100',
  sunk:  'bg-orange-700',  // zatopiony statek – ciemny pomarańcz
}
const COMBAT_HOVER: Record<CellState, string> = {
  empty: 'bg-blue-300',
  ship:  'bg-gray-300',
  hit:   'bg-red-400',
  miss:  'bg-slate-200',
  sunk:  'bg-orange-600',
}

// ─── Kolory trybu rozstawiania ─────────────────────────────────────────────
// 'excluded' – strefa wykluczenia wokół już postawionych statków
type PlacementDisplay = 'empty' | 'placed' | 'excluded' | 'preview-valid' | 'preview-invalid'

const PLACEMENT_COLOR: Record<PlacementDisplay, string> = {
  'empty':           'bg-blue-500',
  'placed':          'bg-gray-500',
  'excluded':        'bg-blue-800',
  'preview-valid':   'bg-green-400',
  'preview-invalid': 'bg-red-400',
}
const PLACEMENT_HOVER: Record<PlacementDisplay, string> = {
  'empty':           'bg-blue-300',
  'placed':          'bg-gray-400',
  'excluded':        'bg-blue-700',
  'preview-valid':   'bg-green-300',
  'preview-invalid': 'bg-red-300',
}

// ─── Tworzenie siatek testowych ────────────────────────────────────────────
function createEmptyGrid(): BoardGrid {
  return Array.from({ length: 10 }, () => Array(10).fill('empty'))
}

function createTestGrid(): BoardGrid {
  const g = createEmptyGrid()
  for (let c = 1; c <= 4; c++) g[1][c] = 'ship'
  for (let c = 6; c <= 8; c++) g[3][c] = 'ship'
  g[5][0] = 'ship'; g[5][1] = 'ship'
  g[7][4] = 'ship'
  return g
}

// ─── Animacja wybuchu ──────────────────────────────────────────────────────
function ExplosionOverlay({ isHit }: { isHit: boolean }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-20 overflow-visible">
      <div className={`absolute w-10 h-10 rounded-full border-2 animate-explode-ring ${
        isHit ? 'border-orange-400' : 'border-blue-300'
      }`} />
      <div className="absolute animate-explode-core text-2xl leading-none">
        {isHit ? '💥' : '💧'}
      </div>
      {[...Array(4)].map((_, i) => (
        <div
          key={i}
          className="absolute text-xs animate-explode-spark"
          style={{ rotate: `${i * 90}deg`, translate: '0 -10px', animationDelay: `${i * 40}ms` }}
        >
          {isHit ? '✦' : '·'}
        </div>
      ))}
    </div>
  )
}

// ─── Konfiguracja trybu rozstawiania ──────────────────────────────────────
interface PlacementConfig {
  placedShips: PlacedShip[]
  selectedShip: { size: number; orientation: Orientation } | null
  onPlace: (row: number, col: number) => void
}

interface BoardProps {
  // Opcjonalna siatka startowa dla trybu walki (zastępuje domyślny układ testowy)
  initialGrid?: BoardGrid
  readonly?: boolean
  showShips?: boolean
  onCellClick?: (row: number, col: number) => void
  // Gdy podany – aktywuje tryb rozstawiania statków zamiast trybu walki
  placement?: PlacementConfig
}

export default function Board({ initialGrid, readonly = false, showShips = true, onCellClick, placement }: BoardProps) {
  const isPlacementMode = !!placement

  // Stan siatki – używany tylko w trybie walki; initialGrid ma pierwszeństwo przed siatką testową
  const [grid, setGrid] = useState<BoardGrid>(() => {
    if (initialGrid) return initialGrid.map(r => [...r])
    return isPlacementMode ? createEmptyGrid() : createTestGrid()
  })
  // Zbiór kluczy pól z aktywną animacją wybuchu
  const [explosions, setExplosions] = useState<Set<string>>(new Set())
  // Aktualnie podświetlone pole [row, col]
  const [hoveredCell, setHoveredCell] = useState<[number, number] | null>(null)

  // ── Placement: obliczanie podglądu i walidacja pozycji ──────────────────

  // Komórki, które zająłby statek w podświetlonym miejscu
  const previewCells = useMemo(() => {
    if (!isPlacementMode || !placement.selectedShip || !hoveredCell) return null
    return computeCells(hoveredCell[0], hoveredCell[1], placement.selectedShip.size, placement.selectedShip.orientation)
  }, [isPlacementMode, placement, hoveredCell])

  const previewValid = useMemo(() => {
    if (!previewCells || !placement) return false
    return isValidPlacement(previewCells, placement.placedShips)
  }, [previewCells, placement])

  // Zbiory komórek do szybkiego lookup przy renderowaniu
  const previewCellSet = useMemo(
    () => new Set(previewCells?.map(([r, c]) => `${r}-${c}`) ?? []),
    [previewCells],
  )
  const placedCellSet = useMemo(
    () => new Set(placement?.placedShips.flatMap(s => s.cells.map(([r, c]) => `${r}-${c}`) ?? [])),
    [placement],
  )

  // Strefa wykluczenia – komórki sąsiadujące ze statkami (zakaz stawiania)
  const exclusionZoneSet = useMemo(
    () => isPlacementMode ? computeExclusionZone(placement!.placedShips) : new Set<string>(),
    [isPlacementMode, placement],
  )

  // ── Combat: logika strzału z animacją ───────────────────────────────────

  const triggerExplosion = useCallback((row: number, col: number) => {
    const key = `${row}-${col}`
    setExplosions(prev => new Set(prev).add(key))
    setTimeout(() => {
      setExplosions(prev => { const n = new Set(prev); n.delete(key); return n })
    }, EXPLOSION_MS)
  }, [])

  function handleCombatClick(row: number, col: number) {
    if (readonly) return
    const state = grid[row][col]
    if (state === 'hit' || state === 'miss' || state === 'sunk') return

    setGrid(prev => {
      const next = prev.map(r => [...r])
      next[row][col] = next[row][col] === 'ship' ? 'hit' : 'miss'
      return next
    })
    triggerExplosion(row, col)
    onCellClick?.(row, col)
  }

  function visibleCombatState(state: CellState): CellState {
    return !showShips && state === 'ship' ? 'empty' : state
  }

  // ── Rendering komórki ────────────────────────────────────────────────────

  function renderCell(rowIdx: number, colIdx: number) {
    const key      = `${rowIdx}-${colIdx}`
    const hovered  = hoveredCell?.[0] === rowIdx && hoveredCell?.[1] === colIdx
    const exploding = explosions.has(key)

    if (isPlacementMode) {
      // Wyznaczenie stanu wizualnego w trybie rozstawiania
      // Kolejność priorytetów: podgląd > postawiony statek > strefa wykluczenia > puste
      let display: PlacementDisplay = 'empty'
      if (previewCellSet.has(key))        display = previewValid ? 'preview-valid' : 'preview-invalid'
      else if (placedCellSet.has(key))    display = 'placed'
      else if (exclusionZoneSet.has(key)) display = 'excluded'

      const bg = hovered ? PLACEMENT_HOVER[display] : PLACEMENT_COLOR[display]

      return (
        <div
          key={colIdx}
          className={`relative w-7 h-7 sm:w-10 sm:h-10 md:w-12 md:h-12 border border-blue-900 flex items-center justify-center
            select-none transition-colors duration-100 ${bg}`}
          onClick={() => {
            if (!placement!.selectedShip || !previewCells || !previewValid) return
            placement!.onPlace(rowIdx, colIdx)
          }}
          onMouseEnter={() => setHoveredCell([rowIdx, colIdx])}
          onMouseLeave={() => setHoveredCell(null)}
        />
      )
    }

    // Tryb walki
    const state    = visibleCombatState(grid[rowIdx][colIdx])
    const canShoot = state !== 'hit' && state !== 'miss' && state !== 'sunk'
    const bg       = hovered && canShoot ? COMBAT_HOVER[state] : COMBAT_COLOR[state]

    return (
      <div
        key={colIdx}
        className={`relative w-7 h-7 sm:w-10 sm:h-10 md:w-12 md:h-12 border border-blue-900 flex items-center justify-center
          text-xs sm:text-sm font-bold select-none transition-colors duration-100 ${bg}`}
        onClick={() => handleCombatClick(rowIdx, colIdx)}
        onMouseEnter={() => setHoveredCell([rowIdx, colIdx])}
        onMouseLeave={() => setHoveredCell(null)}
      >
        {state === 'miss' && <span className="text-slate-400 text-sm sm:text-xl leading-none font-black">×</span>}
        {state === 'sunk' && <span className="text-orange-200 text-xs sm:text-base leading-none">⚓</span>}
        {exploding && <ExplosionOverlay isHit={grid[rowIdx][colIdx] === 'hit'} />}
      </div>
    )
  }

  // ── Renderowanie planszy ─────────────────────────────────────────────────

  // Kursor celownika aktywny gdy statek jest wybrany (placement) lub w trybie walki
  const showCrosshair = isPlacementMode ? !!placement.selectedShip : !readonly

  return (
    <div className={`inline-block ${showCrosshair ? 'crosshair-cursor' : ''}`}>
      {/* Nagłówek kolumn – offset dopasowany do szerokości etykiety wiersza */}
      <div className="flex ml-7 sm:ml-10 md:ml-12">
        {COL_LABELS.map(label => (
          <div key={label} className="w-7 sm:w-10 md:w-12 h-6 sm:h-7 flex items-center justify-center text-xs sm:text-sm font-semibold text-gray-400">
            {label}
          </div>
        ))}
      </div>

      {/* Wiersze planszy */}
      {Array.from({ length: 10 }, (_, rowIdx) => (
        <div key={rowIdx} className="flex">
          <div className="w-7 h-7 sm:w-10 sm:h-10 md:w-12 md:h-12 flex items-center justify-center text-xs sm:text-sm font-semibold text-gray-400">
            {ROW_LABELS[rowIdx]}
          </div>
          {Array.from({ length: 10 }, (_, colIdx) => renderCell(rowIdx, colIdx))}
        </div>
      ))}
    </div>
  )
}
