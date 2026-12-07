import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // GitHub Pages serves this repository project site under /bingo/.
  base: '/bingo/',
  plugins: [react()],
});
