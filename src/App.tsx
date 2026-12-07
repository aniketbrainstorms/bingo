import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Check, ChevronRight, Copy, Crown, LoaderCircle, Moon, RefreshCw, Shuffle, Sun, Users, Wifi, WifiOff } from 'lucide-react';
import { configured, supabase, shuffledBoard, completedLines, type Game, type Move, type Player } from './lib';

type Screen = 'home' | 'lobby' | 'board' | 'game' | 'result';
const letters = ['B', 'I', 'N', 'G', 'O'];

export default function App() {
  const [screen, setScreen] = useState<Screen>('home');
  const [name, setName] = useState('Player');
  const [room, setRoom] = useState('');
  const [game, setGame] = useState<Game | null>(null);
  const [players, setPlayers] = useState<Player[]>([]);
  const [moves, setMoves] = useState<Move[]>([]);
  const [board, setBoard] = useState<number[]>(shuffledBoard());
  const [editing, setEditing] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [dark, setDark] = useState(true);
  const [userId, setUserId] = useState<string | null>(null);

  const me = players.find(p => p.id === userId);
  const opponent = players.find(p => p.id !== userId);
  const called = useMemo(() => new Set(moves.map(m => m.number_called)), [moves]);
  const myLines = me?.board ? completedLines(me.board, called) : 0;
  const opponentLines = opponent?.board ? completedLines(opponent.board, called) : 0;
  const isMyTurn = !!me && !!game && game.current_turn === me.slot && game.status === 'playing';

  const refresh = useCallback(async (gameId: string) => {
    if (!supabase) return;
    const [g, p, m] = await Promise.all([
      supabase.from('games').select('*').eq('id', gameId).single(),
      supabase.from('players').select('*').eq('game_id', gameId).order('slot'),
      supabase.from('moves').select('*').eq('game_id', gameId).order('move_number'),
    ]);
    if (g.data) setGame(g.data as Game);
    if (p.data) setPlayers(p.data as Player[]);
    if (m.data) setMoves(m.data as Move[]);
  }, []);

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(async ({ data }) => {
      let session = data.session;
      if (!session) {
        const { data: auth, error } = await supabase!.auth.signInAnonymously();
        if (error) setMessage(error.message);
        session = auth.session;
      }
      if (session?.user) {
        setUserId(session.user.id);
        // Restore an unfinished match after refresh/reopening the tab.
        const { data: membership } = await supabase!.from('players').select('game_id, created_at').eq('id', session.user.id).order('created_at', { ascending: false }).limit(1).maybeSingle();
        if (membership?.game_id) {
          const { data: activeGame } = await supabase!.from('games').select('id,status').eq('id', membership.game_id).maybeSingle();
          if (activeGame && activeGame.status !== 'finished') await refresh(activeGame.id);
        }
      }
    });
  }, [refresh]);

  useEffect(() => {
    if (!game?.id || !supabase) return;
    const channel = supabase.channel(`game-${game.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'games', filter: `id=eq.${game.id}` }, () => refresh(game.id))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'players', filter: `game_id=eq.${game.id}` }, () => refresh(game.id))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'moves', filter: `game_id=eq.${game.id}` }, () => refresh(game.id))
      .subscribe();
    const poll = window.setInterval(() => refresh(game.id), 5000);
    return () => { window.clearInterval(poll); void supabase!.removeChannel(channel); };
  }, [game?.id, refresh]);

  useEffect(() => {
    if (game?.status === 'playing') setScreen('game');
    if (game?.status === 'finished') setScreen('result');
    if (game?.status === 'waiting' && players.length) setScreen('lobby');
  }, [game?.status, players.length]);

  async function runRpc<T = any>(fn: string, args: Record<string, unknown>) {
    if (!supabase) throw new Error('Connect Supabase first.');
    const { data, error } = await supabase.rpc(fn, args);
    if (error) throw error;
    return data as T;
  }
  async function createGame() {
    setBusy(true); setMessage('');
    try {
      const result = await runRpc<{ game_id: string }>('create_game', { p_name: name.trim() || 'Player 1' });
      await refresh(result.game_id); setScreen('lobby');
    } catch (e) { setMessage(errorText(e)); } finally { setBusy(false); }
  }
  async function joinGame() {
    setBusy(true); setMessage('');
    try {
      const result = await runRpc<{ game_id: string }>('join_game', { p_room_code: room.trim().toUpperCase(), p_name: name.trim() || 'Player 2' });
      await refresh(result.game_id); setScreen('lobby');
    } catch (e) { setMessage(errorText(e)); } finally { setBusy(false); }
  }
  async function saveBoard() {
    setBusy(true); setMessage('');
    try { await runRpc('save_board', { p_board: board }); await refresh(game!.id); }
    catch (e) { setMessage(errorText(e)); } finally { setBusy(false); }
  }
  async function startGame() {
    setBusy(true); setMessage('');
    try { await runRpc('start_game', { p_game_id: game!.id }); await refresh(game!.id); }
    catch (e) { setMessage(errorText(e)); } finally { setBusy(false); }
  }
  async function callNumber(n: number) {
    if (!isMyTurn || called.has(n) || busy) return;
    setBusy(true); setMessage('');
    try { await runRpc('make_move', { p_number: n }); await refresh(game!.id); }
    catch (e) { setMessage(errorText(e)); } finally { setBusy(false); }
  }
  async function rematch() {
    setBusy(true); setMessage('');
    try {
      const result = await runRpc<{ game_id: string }>('create_rematch', { p_game_id: game!.id });
      await refresh(result.game_id); setScreen('lobby'); setBoard(shuffledBoard());
    } catch (e) { setMessage(errorText(e)); } finally { setBusy(false); }
  }
  function swapCells(a: number, b: number) { setBoard(old => { const next = [...old]; [next[a], next[b]] = [next[b], next[a]]; return next; }); }
  function copyCode() { if (game?.room_code) void navigator.clipboard.writeText(game.room_code); }

  return <main className={dark ? 'app dark' : 'app light'}>
    <header className="topbar"><button className="brand" onClick={() => setScreen('home')}><span className="brand-mark">B</span><span>BINGO<span className="brand-muted"> DUEL</span></span></button><div className="top-actions"><span className="connection"><span className="dot"/> {configured ? 'ONLINE READY' : 'DEMO SETUP'}</span><button className="icon-btn" aria-label="Toggle theme" onClick={() => setDark(!dark)}>{dark ? <Sun size={17}/> : <Moon size={17}/>}</button></div></header>
    <section className="content">
      {!configured && <div className="notice"><strong>Backend setup required.</strong> This project includes the multiplayer interface and database migration. Add your Supabase credentials and run <code>supabase/schema.sql</code> to enable online rooms.</div>}
      {message && <div className="error">{message}</div>}

      {screen === 'home' && <div className="home-layout"><div className="hero"><div className="eyebrow"><span className="eyebrow-line"/> THE CLASSIC, RECONNECTED</div><h1>One board.<br/><em>Two players.</em><br/>Five lines to win.</h1><p className="hero-copy">A little strategy, a little luck. Challenge someone anywhere and race to spell BINGO.</p><div className="hero-meta"><span><Users size={15}/> 2 PLAYERS</span><span><Wifi size={15}/> REAL-TIME</span><span>5 × 5 GRID</span></div></div><div className="entry-card"><div className="card-kicker">START A MATCH</div><label className="field-label" htmlFor="player-name">YOUR NAME</label><input id="player-name" value={name} onChange={e => setName(e.target.value)} maxLength={18} placeholder="Enter your name"/><button className="primary-btn" disabled={busy || !configured} onClick={createGame}>{busy ? <LoaderCircle className="spin" size={17}/> : 'Create a room'} <ChevronRight size={17}/></button><div className="or-divider"><span/> OR JOIN A ROOM <span/></div><label className="field-label" htmlFor="room-code">ROOM CODE</label><input id="room-code" className="room-input" value={room} onChange={e => setRoom(e.target.value.toUpperCase().slice(0,6))} placeholder="e.g. A8K29F" maxLength={6}/><button className="secondary-btn" disabled={busy || !configured || room.length < 6} onClick={joinGame}>Join game <ArrowLeft size={16}/></button><p className="small-note">Both players need to open the game on their own device.</p></div></div>}

      {screen === 'lobby' && game && <div className="panel-wrap"><div className="section-heading"><div><div className="eyebrow">ROOM LOBBY</div><h2>Ready when you are.</h2></div><span className="status-pill"><span className="dot"/> WAITING</span></div><div className="room-code-card"><div><span className="field-label">SHARE THIS ROOM CODE</span><div className="room-code">{game.room_code}</div></div><button className="copy-btn" onClick={copyCode}><Copy size={16}/> Copy</button></div><div className="players-row"><PlayerTile player={players.find(p => p.slot === 1)} slot={1} self={me?.slot === 1}/><div className="versus">VS</div><PlayerTile player={players.find(p => p.slot === 2)} slot={2} self={me?.slot === 2}/></div><div className="lobby-bottom"><div><h3>Set up your board</h3><p>Choose where each number goes. Your opponent creates their own arrangement.</p><p className="ready-note">{me?.ready ? '✓ Your board is saved' : 'Your board is not saved yet'} · {opponent?.ready ? 'Opponent ready' : 'Waiting for opponent board'}</p></div><div className="lobby-actions"><button className="secondary-btn compact" onClick={() => { setBoard(me?.board ?? shuffledBoard()); setScreen('board'); }}>Customise board <ChevronRight size={16}/></button>{me?.slot === 1 && <button className="primary-btn compact" disabled={busy || players.length !== 2 || !players.every(p => p.ready)} onClick={startGame}>{busy ? 'Starting…' : 'Start game'} <ChevronRight size={16}/></button>}</div></div><div className="lobby-foot"><span>{players.length}/2 PLAYERS CONNECTED</span><span>ROOM {game.room_code}</span></div></div>}

      {screen === 'board' && game && <div className="panel-wrap"><div className="section-heading"><div><div className="eyebrow">BOARD SETUP</div><h2>Your numbers, your strategy.</h2><p>Drag is not required — select two squares to swap their numbers.</p></div></div><div className="board-tools"><button className="tool-btn" onClick={() => setBoard(shuffledBoard())}><Shuffle size={15}/> Randomise</button><button className="tool-btn" onClick={() => setBoard(Array.from({length:25},(_,i)=>i+1))}><RefreshCw size={15}/> Reset</button></div><div className="bingo-board setup-board"><div className="board-letters">{letters.map(l => <span key={l}>{l}</span>)}</div><div className="number-grid">{board.map((n,i) => <button key={i} className={`number-cell ${editing === i ? 'selected' : ''}`} onClick={() => { if (editing === null) setEditing(i); else { swapCells(editing,i); setEditing(null); } }}>{n}</button>)}</div></div>{editing !== null && <p className="hint">Now select another square to swap with <strong>{board[editing]}</strong>.</p>}<div className="board-footer"><button className="text-btn" onClick={() => setScreen('lobby')}>Back to lobby</button><button className="primary-btn compact" disabled={busy} onClick={async () => { await saveBoard(); setScreen('lobby'); }}>{busy ? 'Saving…' : 'Save my board'} <Check size={16}/></button></div><p className="small-note">Your opponent cannot see or change your board.</p></div>}

      {screen === 'game' && game && me && <div className="game-layout"><div className="game-top"><div><div className="eyebrow">ROOM {game.room_code}</div><h2>Make your move.</h2></div><span className="status-pill"><span className="dot"/> LIVE MATCH</span></div><div className="score-strip"><ScoreCard player={me} active={isMyTurn}/><div className="score-vs">VS</div><ScoreCard player={opponent} active={!isMyTurn}/></div><div className="progress-block"><div className="progress-title"><span>BINGO PROGRESS</span><strong>{me.score} <i>/ 5</i></strong></div><div className="bingo-letters">{letters.map((l,i)=><div key={l} className={`bingo-letter ${i < me.score ? 'earned' : ''}`}><span>{l}</span>{i < me.score && <Check size={12}/>}</div>)}</div></div><div className="board-heading"><span>YOUR BOARD</span><span>{called.size} / 25 CALLED</span></div><div className="bingo-board"><div className="board-letters">{letters.map(l=><span key={l}>{l}</span>)}</div><div className="number-grid">{(me.board ?? []).map((n,i)=><button key={n} disabled={called.has(n) || !isMyTurn || busy} className={`number-cell ${called.has(n) ? 'called' : ''}`} onClick={() => callNumber(n)}>{called.has(n) ? <><span>{n}</span><Check size={15}/></> : n}</button>)}</div></div><div className={`turn-banner ${isMyTurn ? 'my-turn' : ''}`}><div className="turn-indicator">{isMyTurn ? <span className="pulse-dot"/> : <LoaderCircle className="spin" size={16}/>}<div><strong>{isMyTurn ? 'Your turn' : `${opponent?.display_name ?? 'Opponent'} is choosing`}</strong><small>{isMyTurn ? 'Select any number that has not been called.' : 'The board will update as soon as they call a number.'}</small></div></div>{!isMyTurn && <span className="waiting-label">WAITING</span>}</div><div className="history"><span>RECENT CALLS</span><div>{moves.slice(-8).reverse().map(m=><span key={m.id} className="history-chip">{m.number_called}</span>)}{moves.length === 0 && <small>No numbers called yet</small>}</div></div></div>}

      {screen === 'result' && game && <div className="result-card"><div className="trophy"><Crown size={32}/></div><div className="eyebrow">MATCH COMPLETE</div><h1>{game.result === 'draw' ? 'It’s a draw.' : game.winner_id === userId ? 'BINGO!' : `${opponent?.display_name ?? 'Your opponent'} wins.`}</h1><p>{game.result === 'draw' ? 'Both players completed their fifth line on the same move.' : game.winner_id === userId ? 'You connected five lines. Nicely played.' : 'A good game. Ready for a rematch?'}</p><div className="result-scores"><ScoreCard player={me} active={game.winner_id === userId}/><div className="score-vs">VS</div><ScoreCard player={opponent} active={game.winner_id === opponent?.id}/></div><button className="primary-btn" disabled={busy} onClick={rematch}>{busy ? 'Creating…' : 'Play again'} <RefreshCw size={16}/></button><button className="text-btn" onClick={() => { setGame(null); setPlayers([]); setMoves([]); setScreen('home'); }}>Back to home</button></div>}
    </section><footer className="footer"><span>BINGO DUEL</span><span>GOOD GAMES ARE BETTER TOGETHER.</span></footer>
  </main>;
}

function PlayerTile({ player, slot, self }: { player?: Player; slot: 1 | 2; self: boolean }) { return <div className="player-tile"><div className="avatar">{player?.display_name?.slice(0,1).toUpperCase() ?? <Users size={18}/>}</div><span className="field-label">PLAYER {slot}</span><strong>{player?.display_name ?? 'Waiting for player…'}</strong><small>{player ? (self ? 'YOU' : 'CONNECTED') : 'INVITE A FRIEND'}</small></div>; }
function ScoreCard({ player, active }: { player?: Player; active: boolean }) { return <div className={`score-card ${active ? 'active' : ''}`}><span>{player?.display_name ?? 'Opponent'}</span><strong>{String(player?.score ?? 0).padStart(2,'0')}</strong><small>{active ? 'CURRENT TURN' : 'PLAYER SCORE'}</small></div>; }
function errorText(e: unknown) {
  if (e instanceof Error) return e.message;
  if (e && typeof e === 'object') {
    const err = e as { message?: unknown; details?: unknown; hint?: unknown; code?: unknown };
    const parts = [err.message, err.details, err.hint].filter((v): v is string => typeof v === 'string' && v.length > 0);
    if (parts.length) return parts.join(' — ');
    if (typeof err.code === 'string') return `Request failed (${err.code}). Check the Supabase database setup.`;
  }
  return 'Something went wrong. Please try again.';
}
