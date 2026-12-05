import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// base './' so the replay build works as plain static files on any host
export default defineConfig({
  base: './',
  plugins: [react()],
})
