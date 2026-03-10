import type { ShipDefinition, PlacedShip, SelectingShip, Orientation } from '../store/types'
import { SHIP_DEFINITIONS } from '../store/types'

interface ShipPanelProps {
  placedShips: PlacedShip[]
  selectedShip: SelectingShip | null
  orientation: Orientation
  onSelectShip: (def: ShipDefinition) => void
  onRotate: () => void
  onRandomize: () => void
  onReset: () => void
  onReady: () => void
}

export default function ShipPanel({
  placedShips,
  selectedShip,
  orientation,
  onSelectShip,
  onRotate,
  onRandomize,
  onReset,
  onReady,
}: ShipPanelProps) {
  // Liczba postawionych instancji danego typu statku
  function placedCount(defId: string) {
    return placedShips.filter(s => s.definitionId === defId).length
  }

  const allPlaced = SHIP_DEFINITIONS.every(def => placedCount(def.id) >= def.count)
  const anyPlaced = placedShips.length > 0

  return (
    <div className="bg-gray-900 border border-gray-700 rounded-xl p-5 w-full md:w-64 flex flex-col gap-4 select-none">
      <h2 className="text-white font-bold text-base uppercase tracking-widest text-center">
        Twoje statki
      </h2>

      {/* Lista typów statków */}
      <div className="flex flex-col gap-2">
        {SHIP_DEFINITIONS.map(def => {
          const placed     = placedCount(def.id)
          const remaining  = def.count - placed
          const isDone     = remaining === 0
          const isSelected = selectedShip?.definitionId === def.id

          return (
            <button
              key={def.id}
              onClick={() => !isDone && onSelectShip(def)}
              disabled={isDone}
              className={[
                'flex flex-col gap-2 p-3 rounded-lg border text-left transition-all duration-150',
                isDone
                  ? 'opacity-40 cursor-not-allowed border-gray-700 bg-gray-800'
                  : isSelected
                    ? 'border-yellow-400 bg-yellow-950 shadow-[0_0_14px_rgba(250,204,21,0.25)] cursor-pointer'
                    : 'border-gray-600 bg-gray-800 hover:border-gray-400 hover:bg-gray-700 cursor-pointer',
              ].join(' ')}
            >
              <div className="flex justify-between items-center">
                <span className={`text-sm font-semibold ${
                  isSelected ? 'text-yellow-300' : isDone ? 'text-gray-500' : 'text-gray-300'
                }`}>
                  {def.name}
                </span>
                <span className={`text-xs font-mono ${isDone ? 'text-green-500' : 'text-gray-400'}`}>
                  {isDone ? '✓' : def.count > 1 ? `${remaining}/${def.count}` : '×1'}
                </span>
              </div>

              {/* Wizualizacja długości statku jako szereg pól */}
              <div className="flex gap-0.5">
                {Array.from({ length: def.size }, (_, i) => (
                  <div
                    key={i}
                    className={[
                      'h-5 w-5 rounded-sm transition-colors',
                      isDone     ? 'bg-gray-600'   :
                      isSelected ? 'bg-yellow-400' : 'bg-gray-400',
                    ].join(' ')}
                  />
                ))}
              </div>
            </button>
          )
        })}
      </div>

      {/* Obróć */}
      <div className="pt-2 border-t border-gray-700">
        <button
          onClick={onRotate}
          className={[
            'w-full py-2.5 px-3 rounded-lg text-sm font-medium transition-all duration-150',
            'flex items-center justify-center gap-2 cursor-pointer',
            selectedShip
              ? 'bg-blue-700 hover:bg-blue-600 text-white border border-blue-500'
              : 'bg-gray-700 hover:bg-gray-600 text-gray-300 border border-gray-600',
          ].join(' ')}
        >
          <span className="text-base leading-none">
            {orientation === 'horizontal' ? '↔' : '↕'}
          </span>
          <span>{orientation === 'horizontal' ? 'Poziomo' : 'Pionowo'}</span>
          <span className="text-gray-500 text-xs">[R]</span>
        </button>
      </div>

      {/* Losowe rozmieszczenie i Reset */}
      <div className="grid grid-cols-2 gap-2">
        <button
          onClick={onRandomize}
          className="py-2 px-2 rounded-lg text-xs font-medium transition-all duration-150
            bg-indigo-700 hover:bg-indigo-600 text-white border border-indigo-500
            flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <span>🎲</span>
          <span>Losowe</span>
        </button>

        <button
          onClick={onReset}
          disabled={!anyPlaced}
          className={[
            'py-2.5 px-2 rounded-lg text-sm font-medium transition-all duration-150',
            'flex items-center justify-center gap-1.5',
            anyPlaced
              ? 'bg-gray-700 hover:bg-red-900 hover:border-red-700 text-gray-300 hover:text-red-300 border border-gray-600 cursor-pointer'
              : 'bg-gray-800 text-gray-600 border border-gray-700 cursor-not-allowed opacity-50',
          ].join(' ')}
        >
          <span>↺</span>
          <span>Reset</span>
        </button>
      </div>

      {/* Gotowy do gry – aktywny przycisk gdy wszystkie statki postawione */}
      <button
        onClick={allPlaced ? onReady : undefined}
        disabled={!allPlaced}
        className={[
          'w-full py-3 px-3 rounded-lg text-base font-bold transition-all duration-200',
          allPlaced
            ? 'bg-green-600 hover:bg-green-500 text-white border border-green-400 cursor-pointer shadow-[0_0_16px_rgba(34,197,94,0.35)] hover:shadow-[0_0_22px_rgba(34,197,94,0.55)]'
            : 'bg-gray-800 text-gray-600 border border-gray-700 cursor-not-allowed',
        ].join(' ')}
      >
        {allPlaced ? '▶ Gotowy do gry!' : 'Gotowy do gry'}
      </button>
    </div>
  )
}
