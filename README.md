# Bingo Duel

A responsive two-player Bingo game built with React, TypeScript, Vite and Supabase.

## Features
- Room creation and six-character invite codes
- Anonymous Supabase authentication
- Independent 5×5 boards with shuffle, reset and manual square swapping
- Strict alternating turns
- Shared called-number history and live board updates
- Server-side line detection and scoring (5 rows, 5 columns, 2 diagonals)
- Simultaneous fifth-point finish is a draw
- Responsive dark/light interface

## Run locally

1. Install Node.js 20 or newer.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Create a Supabase project. In **Authentication → Providers**, enable **Anonymous Sign-Ins**.
4. Open the Supabase SQL Editor and run the complete `supabase/schema.sql` file.
5. Copy `.env.example` to `.env` and add your Supabase project URL and anon/public key:
   ```env
   VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
   VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY
   ```
6. Start the development server:
   ```bash
   npm run dev
   ```

For production, deploy the Vite app to Vercel or another static host and set the same environment variables in the hosting dashboard.

## Current MVP notes
- The original room creator starts the match after both players have saved boards.
- The room creator starts a rematch; the opponent joins the new room code. A coordinated one-click rematch invitation flow is a follow-up improvement.
- The app refreshes state on Realtime events and polls every five seconds as a fallback.
- Configure Supabase Auth rate limits and production abuse controls before opening the app publicly.

## Deployment

This project deploys to GitHub Pages automatically whenever changes are pushed to the `main` branch. The deployment workflow is also available for manual runs under GitHub Actions.
