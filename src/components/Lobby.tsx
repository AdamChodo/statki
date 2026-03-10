import { useState, useEffect, useRef } from 'react'
import { supabase } from '../lib/supabaseClient'

export interface GameSession {
  gameId: string
  playerId: string
  playerNumber: 1 | 2
}

interface LobbyProps {
  onEnterGame: (session: GameSession) => void
}

const NICKNAME_KEY = 'statki_nickname'

type Status = 'idle' | 'creating' | 'joining' | 'created'

export default function Lobby({ onEnterGame }: LobbyProps) {
  const [nickname, setNickname] = useState<string>(
    () => sessionStorage.getItem(NICKNAME_KEY) ?? '',
  )
  const [joinCode, setJoinCode] = useState('')
  const [status,   setStatus]  = useState<Status>('idle')
  const [error,    setError]   = useState('')
  const [roomCode, setRoomCode] = useState('')
  const [copied,   setCopied]  = useState(false)

  // Ref z sesją – żeby efekt Realtime nie złapał starych wartości z closure
  const sessionRef    = useRef<GameSession | null>(null)
  const onEnterGameRef = useRef(onEnterGame)
  useEffect(() => { onEnterGameRef.current = onEnterGame }, [onEnterGame])

  // ── Realtime: nasłuchuj na zmianę statusu gry gdy czekamy na gracza ───
  useEffect(() => {
    if (status !== 'created' || !sessionRef.current) return

    const { gameId } = sessionRef.current

    const channel = supabase
      .channel(`lobby-${gameId}`)
      .on(
        'postgres_changes',
        {
          event:  'UPDATE',
          schema: 'public',
          table:  'games',
          filter: `id=eq.${gameId}`,
        },
        payload => {
          // Gdy drugi gracz dołączy, status zmienia się na 'placing'
          if (payload.new.status === 'placing' && sessionRef.current) {
            onEnterGameRef.current(sessionRef.current)
          }
        },
      )
      .subscribe()

    // Posprzątaj subskrypcję gdy komponent odmontuje się lub status się zmieni
    return () => { supabase.removeChannel(channel) }
  }, [status])

  function handleNicknameChange(value: string) {
    setNickname(value)
    sessionStorage.setItem(NICKNAME_KEY, value)
  }

  function validateNickname(): boolean {
    if (nickname.trim().length < 2) {
      setError('Pseudonim musi mieć co najmniej 2 znaki')
      return false
    }
    return true
  }

  // ── Tworzenie nowej gry ────────────────────────────────────────────────
  async function handleCreateGame() {
    if (!validateNickname()) return
    setStatus('creating')
    setError('')

    const { data: player, error: playerErr } = await supabase
      .from('players')
      .insert({ nickname: nickname.trim() })
      .select('id')
      .single()

    if (playerErr) { setError(playerErr.message); setStatus('idle'); return }

    const { data: game, error: gameErr } = await supabase
      .from('games')
      .insert({ player1_id: player.id, status: 'waiting' })
      .select('id, code')
      .single()

    if (gameErr) { setError(gameErr.message); setStatus('idle'); return }

    // Zapisz sesję w refie zanim ustawimy status, bo efekt Realtime od razu odpali
    sessionRef.current = { gameId: game.id, playerId: player.id, playerNumber: 1 }
    setRoomCode(game.code)
    setStatus('created')
  }

  // ── Dołączanie do istniejącej gry ──────────────────────────────────────
  async function handleJoinGame() {
    if (!validateNickname()) return
    if (!joinCode.trim()) { setError('Podaj kod pokoju'); return }
    setStatus('joining')
    setError('')

    const { data: game, error: findErr } = await supabase
      .from('games')
      .select('id, status, player2_id')
      .eq('code', joinCode.trim().toUpperCase())
      .single()

    if (findErr || !game) {
      setError('Nie znaleziono gry o podanym kodzie')
      setStatus('idle'); return
    }
    if (game.player2_id)           { setError('Ta gra jest już pełna'); setStatus('idle'); return }
    if (game.status !== 'waiting') { setError('Ta gra już trwa');       setStatus('idle'); return }

    const { data: player, error: playerErr } = await supabase
      .from('players')
      .insert({ nickname: nickname.trim() })
      .select('id')
      .single()

    if (playerErr) { setError(playerErr.message); setStatus('idle'); return }

    // Zmiana statusu na 'placing' wywoła automatyczne przejście u Gracza 1 przez Realtime
    const { error: updateErr } = await supabase
      .from('games')
      .update({ player2_id: player.id, status: 'placing' })
      .eq('id', game.id)

    if (updateErr) { setError(updateErr.message); setStatus('idle'); return }

    // Gracz 2 przechodzi od razu – nie potrzebuje Realtime
    onEnterGame({ gameId: game.id, playerId: player.id, playerNumber: 2 })
  }

  async function handleCopyCode() {
    await navigator.clipboard.writeText(roomCode)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const busy = status === 'creating' || status === 'joining'

  return (
    <div className="min-h-screen bg-gray-950 flex flex-col items-center justify-center gap-8 px-4">

      <div className="text-center">
        <h1 className="text-5xl font-bold text-white tracking-wide">statki</h1>
        <p className="text-gray-500 text-sm mt-1 tracking-widest uppercase">Multiplayer</p>
      </div>

      <div className="bg-gray-900 border border-gray-700 rounded-2xl p-8 w-full max-w-sm flex flex-col gap-6">

        {/* Pseudonim */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-semibold text-gray-400 uppercase tracking-wider">
            Twój pseudonim
          </label>
          <input
            type="text"
            value={nickname}
            onChange={e => handleNicknameChange(e.target.value)}
            placeholder="np. Kapitan"
            maxLength={20}
            disabled={busy || status === 'created'}
            className="bg-gray-800 border border-gray-600 rounded-lg px-4 py-3
              text-white placeholder-gray-600 text-sm
              focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500
              disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          />
        </div>

        {/* ── Stan: oczekiwanie na gracza po stworzeniu gry ─────────────── */}
        {status === 'created' && (
          <div className="flex flex-col gap-4">

            {/* Kod pokoju */}
            <div className="bg-gray-800 border border-gray-700 rounded-xl p-4 flex flex-col gap-3">
              <p className="text-gray-400 text-xs font-semibold uppercase tracking-wider text-center">
                Podaj ten kod znajomemu
              </p>
              <div className="flex items-center gap-2">
                <div className="flex-1 bg-gray-900 border border-gray-600 rounded-lg px-4 py-3 text-center">
                  <span className="text-3xl font-bold font-mono tracking-[0.3em] text-white">
                    {roomCode}
                  </span>
                </div>
                <button
                  onClick={handleCopyCode}
                  title="Kopiuj kod"
                  className={`p-3 rounded-lg border transition-all cursor-pointer ${
                    copied
                      ? 'bg-green-800 border-green-600 text-green-300'
                      : 'bg-gray-700 border-gray-600 text-gray-300 hover:bg-gray-600'
                  }`}
                >
                  {copied ? '✓' : '⎘'}
                </button>
              </div>
            </div>

            {/* Wskaźnik oczekiwania z animacją */}
            <div className="flex flex-col items-center gap-3 py-2">
              <div className="flex items-center gap-3">
                {/* Trzy pulsujące kropki */}
                {[0, 1, 2].map(i => (
                  <span
                    key={i}
                    className="w-2.5 h-2.5 rounded-full bg-blue-500 animate-pulse"
                    style={{ animationDelay: `${i * 200}ms` }}
                  />
                ))}
              </div>
              <p className="text-gray-400 text-sm">Czekam na dołączenie gracza…</p>
              <p className="text-gray-600 text-xs">
                Gra rozpocznie się automatycznie
              </p>
            </div>

            {/* Separator */}
            <div className="flex items-center gap-3">
              <div className="flex-1 h-px bg-gray-800" />
              <span className="text-xs text-gray-700">lub</span>
              <div className="flex-1 h-px bg-gray-800" />
            </div>

            {/* Fallback: zagraj sam (testowanie) */}
            <button
              onClick={() => sessionRef.current && onEnterGame(sessionRef.current)}
              className="w-full py-2.5 rounded-lg text-sm font-medium
                bg-gray-700 hover:bg-gray-600 text-gray-400 hover:text-gray-200
                border border-gray-600 transition-all cursor-pointer"
            >
              Zagraj sam (tryb testowy)
            </button>

            <button
              onClick={() => { setStatus('idle'); setRoomCode(''); sessionRef.current = null }}
              className="text-xs text-gray-700 hover:text-gray-500 transition-colors cursor-pointer text-center"
            >
              ← Anuluj i wróć
            </button>
          </div>
        )}

        {/* ── Formularze create / join ───────────────────────────────────── */}
        {status !== 'created' && (
          <>
            <button
              onClick={handleCreateGame}
              disabled={busy}
              className="w-full py-3 rounded-xl text-base font-bold
                bg-blue-700 hover:bg-blue-600 disabled:bg-gray-700
                text-white disabled:text-gray-500
                border border-blue-500 disabled:border-gray-600
                transition-all cursor-pointer disabled:cursor-not-allowed"
            >
              {status === 'creating' ? (
                <span className="flex items-center justify-center gap-2">
                  <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  Tworzenie gry…
                </span>
              ) : '⊕ Stwórz grę'}
            </button>

            <div className="flex items-center gap-3">
              <div className="flex-1 h-px bg-gray-700" />
              <span className="text-xs text-gray-600 uppercase tracking-wider">lub dołącz</span>
              <div className="flex-1 h-px bg-gray-700" />
            </div>

            <div className="flex flex-col gap-2">
              <label className="text-xs font-semibold text-gray-400 uppercase tracking-wider">
                Kod pokoju
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={joinCode}
                  onChange={e => { setJoinCode(e.target.value.toUpperCase()); setError('') }}
                  onKeyDown={e => e.key === 'Enter' && handleJoinGame()}
                  placeholder="np. A3K7PX"
                  maxLength={6}
                  disabled={busy}
                  className="flex-1 bg-gray-800 border border-gray-600 rounded-lg px-4 py-3
                    text-white placeholder-gray-600 text-sm font-mono tracking-widest uppercase
                    focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500
                    disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                />
                <button
                  onClick={handleJoinGame}
                  disabled={busy || joinCode.length < 6}
                  className="px-4 py-3 rounded-lg text-sm font-bold
                    bg-gray-700 hover:bg-gray-600 disabled:bg-gray-800
                    text-gray-200 disabled:text-gray-600
                    border border-gray-600 disabled:border-gray-700
                    transition-all cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                >
                  {status === 'joining'
                    ? <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin block" />
                    : 'Dołącz →'}
                </button>
              </div>
            </div>
          </>
        )}

        {/* Komunikat błędu */}
        {error && (
          <p className="text-red-400 text-xs text-center bg-red-950 border border-red-900 rounded-lg px-3 py-2">
            ⚠ {error}
          </p>
        )}
      </div>
    </div>
  )
}
