import type { PlacedShip, Orientation } from './types'
import { SHIP_DEFINITIONS } from './types'

// Tasowanie tablicy algorytmem Fisher-Yates
function shuffle<T>(arr: T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

// Losuje prawidłowe rozmieszczenie wszystkich statków na planszy
export function randomPlacement(): PlacedShip[] {
  const result: PlacedShip[] = []

  for (const def of SHIP_DEFINITIONS) {
    for (let instance = 0; instance < def.count; instance++) {
      // Przetasowane pozycje i orientacje dla urozmaicenia rozkładu
      const positions: Array<[number, number]> = shuffle(
        Array.from({ length: 100 }, (_, i) => [Math.floor(i / 10), i % 10] as [number, number]),
      )
      const orientations = shuffle<Orientation>(['horizontal', 'vertical'])

      let placed = false
      outer: for (const orientation of orientations) {
        for (const [r, c] of positions) {
          const cells = computeCells(r, c, def.size, orientation)
          if (isValidPlacement(cells, result)) {
            result.push({ definitionId: def.id, instanceIndex: instance, row: r, col: c, orientation, cells })
            placed = true
            break outer
          }
        }
      }

      // Awaryjny restart gdy nie znaleziono miejsca (skrajnie rzadkie)
      if (!placed) return randomPlacement()
    }
  }

  return result
}

// Oblicza komórki zajmowane przez statek od podanej pozycji
export function computeCells(
  row: number,
  col: number,
  size: number,
  orientation: Orientation,
): Array<[number, number]> {
  return Array.from({ length: size }, (_, i) =>
    orientation === 'horizontal'
      ? ([row, col + i] as [number, number])
      : ([row + i, col] as [number, number]),
  )
}

// Zwraca zbiór komórek, na których nie wolno stawiać statków:
// zajęte przez istniejące statki + wszystkie komórki z nimi sąsiadujące (w tym po przekątnej)
export function computeExclusionZone(placedShips: PlacedShip[]): Set<string> {
  const zone = new Set<string>()
  for (const ship of placedShips) {
    for (const [r, c] of ship.cells) {
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const nr = r + dr
          const nc = c + dc
          if (nr >= 0 && nr <= 9 && nc >= 0 && nc <= 9) zone.add(`${nr}-${nc}`)
        }
      }
    }
  }
  return zone
}

// Sprawdza czy pozycja jest prawidłowa:
// - mieści się na planszy
// - nie nakłada się na inne statki
// - nie styka się z innymi statkami (nawet po przekątnej)
export function isValidPlacement(
  cells: Array<[number, number]>,
  placedShips: PlacedShip[],
): boolean {
  if (cells.some(([r, c]) => r < 0 || r > 9 || c < 0 || c > 9)) return false
  const zone = computeExclusionZone(placedShips)
  return !cells.some(([r, c]) => zone.has(`${r}-${c}`))
}
