export type Orientation = 'horizontal' | 'vertical'

export interface ShipDefinition {
  id: string
  name: string
  size: number
  count: number
}

// Definicje wszystkich typów statków w grze
export const SHIP_DEFINITIONS: ShipDefinition[] = [
  { id: 'carrier',    name: 'Lotniskowiec', size: 5, count: 1 },
  { id: 'battleship', name: 'Pancernik',    size: 4, count: 1 },
  { id: 'cruiser',    name: 'Krążownik',    size: 3, count: 2 },
  { id: 'destroyer',  name: 'Niszczyciel',  size: 2, count: 1 },
]

// Statek postawiony na planszy
export interface PlacedShip {
  definitionId: string
  instanceIndex: number           // indeks dla typów z count > 1
  row: number
  col: number
  orientation: Orientation
  cells: Array<[number, number]>  // zajmowane komórki (dla szybkiego lookup)
}

// Statek aktualnie wybrany do postawienia
export interface SelectingShip {
  definitionId: string
  instanceIndex: number
  size: number
}
