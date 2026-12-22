import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Relative paths, so the site works at any address, including a fork's.
export default defineConfig({ base: './', plugins: [react()] });
