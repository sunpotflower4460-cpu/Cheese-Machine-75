import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  base: './', // also works below a sub-path, such as GitHub Pages
  plugins: [react(), tailwindcss()],
})
