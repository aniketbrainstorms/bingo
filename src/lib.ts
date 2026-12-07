import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
export const configured = Boolean(url && key && !url.includes('YOUR_PROJECT'));
export const supabase = configured ? createClient(url!, key!) : null;

export type Player = { id: string; game_id: string; slot: 1 | 2; display_name: string; score: number; board: number[] | null; ready: boolean };
export type Game = { id: string; room_code: string; status: 'waiting' | 'playing' | 'finished'; current_turn: 1 | 2; winner_id: string | null; result: 'player1' | 'player2' | 'draw' | null };
export type Move = { id: number; player_id: string; number_called: number; move_number: number };

export function shuffledBoard() {
  return Array.from({ length: 25 }, (_, i) => i + 1).sort(() => Math.random() - 0.5);
}
export function completedLines(board: number[], called: Set<number>) {
  const lines: number[][] = [];
  for (let r = 0; r < 5; r++) lines.push(board.slice(r * 5, r * 5 + 5));
  for (let c = 0; c < 5; c++) lines.push(Array.from({ length: 5 }, (_, r) => board[r * 5 + c]));
  lines.push(Array.from({ length: 5 }, (_, i) => board[i * 6]));
  lines.push(Array.from({ length: 5 }, (_, i) => board[(i + 1) * 4]));
  return lines.filter(line => line.every(n => called.has(n))).length;
}
