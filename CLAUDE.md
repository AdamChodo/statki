# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev       # Start dev server (Vite HMR)
npm run build     # Type-check + production build (tsc -b && vite build)
npm run lint      # ESLint (TypeScript + React hooks + React Refresh rules)
npm run preview   # Serve the production build locally
```

No test runner is configured yet.

## Stack

- **Vite 7** — bundler and dev server
- **React 19** + **TypeScript 5.9**
- **Tailwind CSS v4** — configured via `@tailwindcss/vite` Vite plugin; no `tailwind.config.*` file, styles are imported with `@import "tailwindcss"` in `src/index.css`
- **Supabase JS v2** (`@supabase/supabase-js`) — installed, not yet wired up

## Architecture

The project is a blank slate for a multiplayer Battleships (statki) game. Currently only the entry point exists:

- `src/main.tsx` — React root mount
- `src/App.tsx` — top-level component, currently just the title screen
- `src/index.css` — single Tailwind import, no custom CSS

Supabase client setup (creating `src/lib/supabaseClient.ts` with `createClient`) will be the first integration step when backend work begins.

## Project Conventions

- Components go in `src/components/`
- Game state logic goes in `src/store/`
- Variable and file names in English, comments in Polish
- Do not install new UI libraries without asking the user first
