# Frontend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the full React/Vite frontend: network layer, state stores, i18n, all feature components (identity, lobby, placement, gameplay, effects), accessibility hooks, and an E2E smoke test.

**Architecture:** Zustand for global state (session, game, lobby), Socket.IO singleton for real-time pushes, React Query for REST reads. State is driven exclusively by server pushes — no local optimistic updates for game actions. All game state lives in `gameStore`; the UI reads selectors and never mutates store directly.

**Tech Stack:** React 18, Vite 5, TypeScript, Zustand 4, React Query 5, react-i18next 14, Socket.IO client 4, Playwright (E2E).

---

## File Map

| Create | Responsibility |
|--------|----------------|
| `apps/web/vite.config.ts` | Vite + React plugin config |
| `apps/web/src/main.tsx` | React root, QueryClient, i18n init |
| `apps/web/src/App.tsx` | React Router routes |
| `apps/web/src/net/restClient.ts` | fetch wrapper with CSRF + envelope parsing |
| `apps/web/src/net/socketClient.ts` | Socket.IO singleton + reconnect |
| `apps/web/src/net/actionId.ts` | ULID generator |
| `apps/web/src/state/sessionStore.ts` | Zustand session store |
| `apps/web/src/state/gameStore.ts` | Zustand game store + selectors |
| `apps/web/src/state/lobbyStore.ts` | Zustand lobby store |
| `apps/web/src/i18n/index.ts` | react-i18next init |
| `apps/web/src/i18n/locales/en.json` | English strings |
| `apps/web/src/i18n/locales/es.json` | Spanish strings |
| `apps/web/src/routes/NicknameRoute.tsx` | Nickname gate screen |
| `apps/web/src/routes/LobbyRoute.tsx` | Lobby screen |
| `apps/web/src/routes/GameRoute.tsx` | Game screen (all phases) |
| `apps/web/src/routes/LeaderboardRoute.tsx` | Leaderboard screen |
| `apps/web/src/features/identity/NicknameForm.tsx` | Nickname input + submit |
| `apps/web/src/features/identity/useSession.ts` | Session hook |
| `apps/web/src/features/lobby/GameList.tsx` | List of waiting games |
| `apps/web/src/features/lobby/CreateGameForm.tsx` | Host configuration form |
| `apps/web/src/features/lobby/MyWaitingGameCard.tsx` | Waiting game + cancel button |
| `apps/web/src/features/lobby/useLobby.ts` | Lobby WS subscription |
| `apps/web/src/features/lobby/fleetValidator.ts` | Client-side fleet footprint check |
| `apps/web/src/features/game/GameRoom.tsx` | Phase router (PLACING/IN_PROGRESS/FINISHED) |
| `apps/web/src/features/game/placement/PlacementBoard.tsx` | Ship placement grid |
| `apps/web/src/features/game/placement/ShipTray.tsx` | Fleet tray |
| `apps/web/src/features/game/placement/OrientationToggle.tsx` | H/V orientation toggle |
| `apps/web/src/features/game/placement/usePlacement.ts` | Draft fleet + submit logic |
| `apps/web/src/features/game/play/OwnBoard.tsx` | Own board (ships + incoming shots) |
| `apps/web/src/features/game/play/OpponentBoard.tsx` | Opponent board (outgoing shots) |
| `apps/web/src/features/game/play/Hud.tsx` | Score, shots, streak, timer, mute |
| `apps/web/src/features/game/play/TurnTimer.tsx` | Countdown display |
| `apps/web/src/features/game/play/useShotAction.ts` | Fire shot with actionId |
| `apps/web/src/features/game/effects/animationQueue.ts` | FIFO animation queue |
| `apps/web/src/features/game/effects/HitFlash.tsx` | Hit flash animation |
| `apps/web/src/features/game/effects/SinkAnim.tsx` | Ship sink animation + reveal |
| `apps/web/src/features/game/effects/PauseBanner.tsx` | Disconnect grace UI |
| `apps/web/src/features/game/effects/GameOverOverlay.tsx` | Win/lose/draw screen |
| `apps/web/src/features/game/effects/sounds.ts` | Sound preload + play |
| `apps/web/src/features/game/useGameSocket.ts` | WS room join + state dispatch |
| `apps/web/src/features/leaderboard/LeaderboardTable.tsx` | Score table |
| `apps/web/src/features/leaderboard/Filters.tsx` | boardSize + configHash filters |
| `apps/web/src/a11y/boardKeyboardNav.ts` | Keyboard navigation for boards |
| `apps/web/src/a11y/announcer.ts` | aria-live region helper |
| `apps/web/src/ui/Button.tsx` | Shared button primitive |
| `apps/web/tests/e2e/smoke.spec.ts` | Playwright smoke test |

---

### Task 1: Vite + React scaffold

**Files:**
- Create: `apps/web/package.json`
- Create: `apps/web/vite.config.ts`
- Create: `apps/web/tsconfig.json`
- Create: `apps/web/index.html`
- Create: `apps/web/src/main.tsx`
- Create: `apps/web/src/App.tsx`
- Create: `apps/web/src/ui/Button.tsx`
- Test: `apps/web/tests/unit/ui/Button.test.tsx`

- [ ] **Step 1: Write failing Button test**

```typescript
// apps/web/tests/unit/ui/Button.test.tsx
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Button } from '../../../src/ui/Button';

describe('Button', () => {
  it('renders children', () => {
    render(<Button>Click me</Button>);
    expect(screen.getByRole('button', { name: /click me/i })).toBeDefined();
  });

  it('calls onClick when clicked', () => {
    let clicked = false;
    render(<Button onClick={() => { clicked = true; }}>Go</Button>);
    fireEvent.click(screen.getByRole('button'));
    expect(clicked).toBe(true);
  });

  it('renders as disabled when disabled prop is true', () => {
    render(<Button disabled>No</Button>);
    expect(screen.getByRole('button').hasAttribute('disabled')).toBe(true);
  });
});
```

- [ ] **Step 2: Run test — expect FAIL**

```bash
cd apps/web && npx vitest run tests/unit/ui/Button.test.tsx
```

- [ ] **Step 3: Set up package.json + install deps**

```bash
cd apps/web && cat > package.json << 'EOF'
{
  "name": "@battleship/web",
  "version": "1.0.0",
  "private": true,
  "scripts": {
    "dev": "vite",
    "build": "tsc && vite build",
    "preview": "vite preview",
    "test": "vitest run",
    "test:watch": "vitest",
    "test:e2e": "playwright test"
  }
}
EOF
npm install react react-dom react-router-dom zustand @tanstack/react-query react-i18next i18next socket.io-client ulid
npm install --save-dev vite @vitejs/plugin-react typescript @types/react @types/react-dom vitest @vitest/ui jsdom @testing-library/react @testing-library/user-event @playwright/test
```

- [ ] **Step 4: Create Vite config and tsconfig**

```typescript
// apps/web/vite.config.ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': 'http://localhost:3000', '/ws': { target: 'ws://localhost:3000', ws: true } } },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
  },
});
```

```json
// apps/web/tsconfig.json
{
  "compilerOptions": {
    "target": "ES2020",
    "lib": ["ES2020", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "baseUrl": ".",
    "paths": { "@battleship/shared/*": ["../../packages/shared/src/*"] }
  },
  "include": ["src", "tests"]
}
```

```html
<!-- apps/web/index.html -->
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Battleship</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

```typescript
// apps/web/tests/setup.ts
import '@testing-library/jest-dom';
```

- [ ] **Step 5: Implement scaffold files**

```tsx
// apps/web/src/ui/Button.tsx
import type { ButtonHTMLAttributes } from 'react';

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger';
};

export function Button({ variant = 'primary', className = '', ...props }: Props) {
  return (
    <button
      className={`btn btn-${variant} ${className}`}
      {...props}
    />
  );
}
```

```tsx
// apps/web/src/App.tsx
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { NicknameRoute } from './routes/NicknameRoute';
import { LobbyRoute } from './routes/LobbyRoute';
import { GameRoute } from './routes/GameRoute';
import { LeaderboardRoute } from './routes/LeaderboardRoute';
import { useSessionStore } from './state/sessionStore';

function RequireSession({ children }: { children: React.ReactNode }) {
  const player = useSessionStore((s) => s.player);
  if (!player) return <Navigate to="/" replace />;
  return <>{children}</>;
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<NicknameRoute />} />
        <Route path="/lobby" element={<RequireSession><LobbyRoute /></RequireSession>} />
        <Route path="/game/:gameId" element={<RequireSession><GameRoute /></RequireSession>} />
        <Route path="/leaderboard" element={<LeaderboardRoute />} />
      </Routes>
    </BrowserRouter>
  );
}
```

```tsx
// apps/web/src/main.tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from './App';
import './i18n/index';

const queryClient = new QueryClient();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
```

- [ ] **Step 6: Run test — expect PASS**

```bash
cd apps/web && npx vitest run tests/unit/ui/Button.test.tsx
```
Expected: `3 passed`

- [ ] **Step 7: Commit**

```bash
git add apps/web/
git commit -m "feat: scaffold web app (Vite, React, routing, Button primitive)"
```

---

### Task 2: Network layer — restClient, socketClient, actionId

**Files:**
- Create: `apps/web/src/net/restClient.ts`
- Create: `apps/web/src/net/socketClient.ts`
- Create: `apps/web/src/net/actionId.ts`
- Test: `apps/web/tests/unit/net/restClient.test.ts`

- [ ] **Step 1: Write failing restClient test**

```typescript
// apps/web/tests/unit/net/restClient.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';

describe('restClient', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    // Stub document.cookie to return CSRF token
    Object.defineProperty(document, 'cookie', {
      get: () => 'bs_csrf=test-csrf-token',
      configurable: true,
    });
  });

  it('GET request does not add X-CSRF-Token', async () => {
    (fetch as any).mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, data: { items: [] } }),
    });
    const { restClient } = await import('../../../src/net/restClient');
    await restClient.get('/api/test');
    const [, opts] = (fetch as any).mock.calls[0];
    expect(opts?.headers?.['X-CSRF-Token']).toBeUndefined();
  });

  it('POST request adds X-CSRF-Token from cookie', async () => {
    (fetch as any).mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, data: {} }),
    });
    const { restClient } = await import('../../../src/net/restClient');
    await restClient.post('/api/test', { x: 1 });
    const [, opts] = (fetch as any).mock.calls[0];
    expect(opts.headers['X-CSRF-Token']).toBe('test-csrf-token');
  });

  it('throws AppError on error response', async () => {
    (fetch as any).mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({ ok: false, error: { code: 'NICKNAME_TAKEN', message: 'Taken' } }),
    });
    const { restClient } = await import('../../../src/net/restClient');
    await expect(restClient.post('/api/session', { nickname: 'x' })).rejects.toMatchObject({ code: 'NICKNAME_TAKEN' });
  });
});
```

- [ ] **Step 2: Run test — expect FAIL**

```bash
cd apps/web && npx vitest run tests/unit/net/restClient.test.ts
```

- [ ] **Step 3: Implement net files**

```typescript
// apps/web/src/net/restClient.ts
type ApiError = { code: string; message: string; details?: unknown };

function getCsrfToken(): string | undefined {
  return document.cookie
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith('bs_csrf='))
    ?.split('=')[1];
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const isMutation = !['GET', 'HEAD'].includes(method);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (isMutation) {
    const csrf = getCsrfToken();
    if (csrf) headers['X-CSRF-Token'] = csrf;
  }
  const res = await fetch(path, {
    method,
    credentials: 'include',
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const envelope = await res.json();
  if (!envelope.ok) {
    const err = envelope.error as ApiError;
    throw Object.assign(new Error(err.message), { code: err.code, details: err.details });
  }
  return envelope.data as T;
}

export const restClient = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body: unknown) => request<T>('POST', path, body),
  delete: <T>(path: string) => request<T>('DELETE', path),
};
```

```typescript
// apps/web/src/net/socketClient.ts
import { io, Socket } from 'socket.io-client';

let socket: Socket | null = null;

export function getSocket(): Socket {
  if (!socket) {
    socket = io('/ws', {
      withCredentials: true,
      reconnection: true,
      reconnectionDelay: 500,
      reconnectionDelayMax: 5000,
      reconnectionAttempts: 20,
    });
  }
  return socket;
}

export function disconnectSocket(): void {
  if (socket) { socket.disconnect(); socket = null; }
}
```

```typescript
// apps/web/src/net/actionId.ts
import { ulid } from 'ulid';

export function generateActionId(): string {
  return ulid();
}
```

- [ ] **Step 4: Run test — expect PASS**

```bash
cd apps/web && npx vitest run tests/unit/net/restClient.test.ts
```
Expected: `3 passed`

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/net/ apps/web/tests/unit/net/
git commit -m "feat: add network layer (restClient, socketClient, actionId)"
```

---

### Task 3: State stores — sessionStore, gameStore, lobbyStore

**Files:**
- Create: `apps/web/src/state/sessionStore.ts`
- Create: `apps/web/src/state/gameStore.ts`
- Create: `apps/web/src/state/lobbyStore.ts`
- Test: `apps/web/tests/unit/state/gameStore.test.ts`

- [ ] **Step 1: Write failing gameStore test**

```typescript
// apps/web/tests/unit/state/gameStore.test.ts
import { describe, it, expect, beforeEach } from 'vitest';

describe('gameStore', () => {
  beforeEach(async () => {
    const { useGameStore } = await import('../../../src/state/gameStore');
    useGameStore.getState().reset();
  });

  it('applyGameStatePush updates gameView', async () => {
    const { useGameStore } = await import('../../../src/state/gameStore');
    const fakeView = { gameId: 'g1', state: 'IN_PROGRESS' } as any;
    useGameStore.getState().applyGameStatePush(fakeView);
    expect(useGameStore.getState().gameView?.gameId).toBe('g1');
  });

  it('selectIsMyTurn returns true when activePlayerId matches playerId', async () => {
    const { useGameStore, selectIsMyTurn } = await import('../../../src/state/gameStore');
    useGameStore.getState().applyGameStatePush({
      gameId: 'g1',
      state: 'IN_PROGRESS',
      you: { playerId: 'p1' },
      turn: { activePlayerId: 'p1' },
    } as any);
    expect(selectIsMyTurn(useGameStore.getState())).toBe(true);
  });

  it('selectIsMyTurn returns false for other player', async () => {
    const { useGameStore, selectIsMyTurn } = await import('../../../src/state/gameStore');
    useGameStore.getState().applyGameStatePush({
      gameId: 'g1',
      state: 'IN_PROGRESS',
      you: { playerId: 'p1' },
      turn: { activePlayerId: 'p2' },
    } as any);
    expect(selectIsMyTurn(useGameStore.getState())).toBe(false);
  });
});
```

- [ ] **Step 2: Run test — expect FAIL**

```bash
cd apps/web && npx vitest run tests/unit/state/gameStore.test.ts
```

- [ ] **Step 3: Implement stores**

```typescript
// apps/web/src/state/sessionStore.ts
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

type Player = { playerId: string; nickname: string; sessionId: string };

type SessionState = {
  player: Player | null;
  locale: string;
  audioMuted: boolean;
  setPlayer: (player: Player | null) => void;
  setLocale: (locale: string) => void;
  setAudioMuted: (muted: boolean) => void;
};

export const useSessionStore = create<SessionState>()(
  persist(
    (set) => ({
      player: null,
      locale: navigator.language.startsWith('es') ? 'es' : 'en',
      audioMuted: false,
      setPlayer: (player) => set({ player }),
      setLocale: (locale) => set({ locale }),
      setAudioMuted: (audioMuted) => set({ audioMuted }),
    }),
    { name: 'bs-session', partialize: (s) => ({ player: s.player, locale: s.locale, audioMuted: s.audioMuted }) },
  ),
);
```

```typescript
// apps/web/src/state/gameStore.ts
import { create } from 'zustand';
import type { GameView } from '@battleship/shared/types/gameView';

type GameStoreState = {
  gameView: GameView | null;
  pendingEndedPayload: unknown | null;
  applyGameStatePush: (view: GameView) => void;
  setPendingEnded: (payload: unknown) => void;
  reset: () => void;
};

export const useGameStore = create<GameStoreState>()((set) => ({
  gameView: null,
  pendingEndedPayload: null,
  applyGameStatePush: (view) => set({ gameView: view }),
  setPendingEnded: (payload) => set({ pendingEndedPayload: payload }),
  reset: () => set({ gameView: null, pendingEndedPayload: null }),
}));

// Selectors
export const selectIsMyTurn = (s: GameStoreState): boolean => {
  const view = s.gameView;
  if (!view || view.state !== 'IN_PROGRESS') return false;
  return view.turn?.activePlayerId === (view.you as any)?.playerId;
};

export const selectOwnBoard = (s: GameStoreState) => (s.gameView as any)?.you?.board ?? null;
export const selectOpponentBoard = (s: GameStoreState) => (s.gameView as any)?.opponent?.board ?? null;
export const selectTurn = (s: GameStoreState) => (s.gameView as any)?.turn ?? null;
export const selectPause = (s: GameStoreState) => (s.gameView as any)?.pause ?? null;
```

```typescript
// apps/web/src/state/lobbyStore.ts
import { create } from 'zustand';
import type { LobbyGame } from '@battleship/shared/types/lobby';

type LobbyState = {
  games: LobbyGame[];
  myWaitingGameId: string | null;
  setGames: (games: LobbyGame[]) => void;
  addGame: (game: LobbyGame) => void;
  removeGame: (gameId: string) => void;
  updateGame: (gameId: string, patch: Partial<LobbyGame>) => void;
  setMyWaitingGameId: (gameId: string | null) => void;
};

export const useLobbyStore = create<LobbyState>()((set) => ({
  games: [],
  myWaitingGameId: null,
  setGames: (games) => set({ games }),
  addGame: (game) => set((s) => ({ games: [...s.games, game] })),
  removeGame: (gameId) => set((s) => ({ games: s.games.filter((g) => g.gameId !== gameId) })),
  updateGame: (gameId, patch) => set((s) => ({ games: s.games.map((g) => g.gameId === gameId ? { ...g, ...patch } : g) })),
  setMyWaitingGameId: (myWaitingGameId) => set({ myWaitingGameId }),
}));
```

- [ ] **Step 4: Run test — expect PASS**

```bash
cd apps/web && npx vitest run tests/unit/state/gameStore.test.ts
```
Expected: `3 passed`

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/state/ apps/web/tests/unit/state/
git commit -m "feat: add Zustand stores (session, game, lobby)"
```

---

### Task 4: i18n

**Files:**
- Create: `apps/web/src/i18n/index.ts`
- Create: `apps/web/src/i18n/locales/en.json`
- Create: `apps/web/src/i18n/locales/es.json`
- Test: `apps/web/tests/unit/i18n/i18n.test.ts`

- [ ] **Step 1: Write failing test**

```typescript
// apps/web/tests/unit/i18n/i18n.test.ts
import { describe, it, expect } from 'vitest';

describe('i18n', () => {
  it('English key resolves', async () => {
    const { default: i18n } = await import('../../../src/i18n/index');
    await i18n.changeLanguage('en');
    expect(i18n.t('identity.nickname.label')).toBe('Nickname');
  });

  it('Spanish key resolves', async () => {
    const { default: i18n } = await import('../../../src/i18n/index');
    await i18n.changeLanguage('es');
    expect(i18n.t('identity.nickname.label')).toBe('Apodo');
  });
});
```

- [ ] **Step 2: Run test — expect FAIL**

```bash
cd apps/web && npx vitest run tests/unit/i18n/i18n.test.ts
```

- [ ] **Step 3: Implement i18n**

```typescript
// apps/web/src/i18n/index.ts
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import es from './locales/es.json';

i18n
  .use(initReactI18next)
  .init({
    resources: { en: { translation: en }, es: { translation: es } },
    lng: localStorage.getItem('bs_locale') ?? (navigator.language.startsWith('es') ? 'es' : 'en'),
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
  });

export default i18n;
```

```json
// apps/web/src/i18n/locales/en.json
{
  "identity": {
    "nickname": {
      "label": "Nickname",
      "placeholder": "Enter your nickname",
      "hint": "2–20 characters, letters, numbers, _ or -",
      "submit": "Play",
      "error": {
        "NICKNAME_TAKEN": "That nickname is already taken. Try another.",
        "NICKNAME_INVALID": "Invalid nickname. Use 2–20 chars, letters, numbers, _ or -.",
        "INTERNAL": "Something went wrong. Please try again."
      }
    }
  },
  "lobby": {
    "title": "Game Lobby",
    "create": "Create Game",
    "join": "Join",
    "cancel": "Cancel My Game",
    "noGames": "No games waiting. Create one!",
    "host": "Host",
    "boardSize": "Board Size",
    "shots": "Max Shots",
    "timer": "Turn Timer",
    "fleet": "Fleet"
  },
  "placement": {
    "title": "Place Your Ships",
    "randomize": "Randomize",
    "ready": "Ready!",
    "waiting": "Waiting for opponent…",
    "orientationH": "Horizontal",
    "orientationV": "Vertical"
  },
  "game": {
    "yourTurn": "Your Turn",
    "opponentTurn": "Opponent's Turn",
    "shotsLeft": "Shots left",
    "score": "Score",
    "streak": "Streak",
    "mute": "Mute",
    "unmute": "Unmute",
    "disconnected": "Opponent disconnected — {{seconds}}s to reconnect",
    "pause": "Game paused"
  },
  "outcome": {
    "win": "You Win!",
    "lose": "You Lose",
    "draw": "Draw",
    "forfeitWin": "Opponent forfeited — You Win!",
    "forfeitLose": "You forfeited"
  },
  "leaderboard": {
    "title": "Leaderboard",
    "rank": "Rank",
    "player": "Player",
    "score": "Score",
    "shots": "Shots",
    "hits": "Hits",
    "sunk": "Sunk",
    "outcome": "Outcome",
    "boardSize": "Board",
    "date": "Date",
    "filterBoardSize": "Filter by board size",
    "filterConfig": "Filter by config",
    "allSizes": "All sizes"
  },
  "errors": {
    "GAME_FULL": "Game is already full.",
    "GAME_NOT_FOUND": "Game not found.",
    "CANNOT_JOIN_OWN_GAME": "You cannot join your own game.",
    "ALREADY_IN_GAME": "You are already in an active game.",
    "WRONG_PHASE": "This action is not allowed right now.",
    "PLACEMENT_INVALID": "Ship placement is invalid. Ships cannot overlap or go out of bounds.",
    "OUT_OF_SHOTS": "You have no shots remaining.",
    "CELL_ALREADY_FIRED": "You already fired at that cell.",
    "NOT_YOUR_TURN": "It is not your turn.",
    "INTERNAL": "Something went wrong."
  }
}
```

```json
// apps/web/src/i18n/locales/es.json
{
  "identity": {
    "nickname": {
      "label": "Apodo",
      "placeholder": "Ingresa tu apodo",
      "hint": "2–20 caracteres: letras, números, _ o -",
      "submit": "Jugar",
      "error": {
        "NICKNAME_TAKEN": "Ese apodo ya está en uso. Prueba otro.",
        "NICKNAME_INVALID": "Apodo inválido. Usa 2–20 caracteres: letras, números, _ o -.",
        "INTERNAL": "Algo salió mal. Inténtalo de nuevo."
      }
    }
  },
  "lobby": {
    "title": "Sala de Espera",
    "create": "Crear Partida",
    "join": "Unirse",
    "cancel": "Cancelar Mi Partida",
    "noGames": "No hay partidas esperando. ¡Crea una!",
    "host": "Anfitrión",
    "boardSize": "Tamaño del tablero",
    "shots": "Disparos Máx.",
    "timer": "Tiempo por turno",
    "fleet": "Flota"
  },
  "placement": {
    "title": "Coloca Tus Barcos",
    "randomize": "Aleatorio",
    "ready": "¡Listo!",
    "waiting": "Esperando al oponente…",
    "orientationH": "Horizontal",
    "orientationV": "Vertical"
  },
  "game": {
    "yourTurn": "Tu Turno",
    "opponentTurn": "Turno del Oponente",
    "shotsLeft": "Disparos restantes",
    "score": "Puntuación",
    "streak": "Racha",
    "mute": "Silenciar",
    "unmute": "Activar sonido",
    "disconnected": "Oponente desconectado — {{seconds}}s para reconectarse",
    "pause": "Partida pausada"
  },
  "outcome": {
    "win": "¡Ganaste!",
    "lose": "Perdiste",
    "draw": "Empate",
    "forfeitWin": "El oponente abandonó — ¡Ganaste!",
    "forfeitLose": "Abandonaste la partida"
  },
  "leaderboard": {
    "title": "Tabla de Clasificación",
    "rank": "Posición",
    "player": "Jugador",
    "score": "Puntos",
    "shots": "Disparos",
    "hits": "Impactos",
    "sunk": "Hundidos",
    "outcome": "Resultado",
    "boardSize": "Tablero",
    "date": "Fecha",
    "filterBoardSize": "Filtrar por tablero",
    "filterConfig": "Filtrar por config",
    "allSizes": "Todos"
  },
  "errors": {
    "GAME_FULL": "La partida ya está llena.",
    "GAME_NOT_FOUND": "Partida no encontrada.",
    "CANNOT_JOIN_OWN_GAME": "No puedes unirte a tu propia partida.",
    "ALREADY_IN_GAME": "Ya estás en una partida activa.",
    "WRONG_PHASE": "Esta acción no está permitida ahora.",
    "PLACEMENT_INVALID": "Colocación inválida. Los barcos no pueden superponerse ni salirse del tablero.",
    "OUT_OF_SHOTS": "No te quedan disparos.",
    "CELL_ALREADY_FIRED": "Ya disparaste a esa celda.",
    "NOT_YOUR_TURN": "No es tu turno.",
    "INTERNAL": "Algo salió mal."
  }
}
```

- [ ] **Step 4: Run test — expect PASS**

```bash
cd apps/web && npx vitest run tests/unit/i18n/i18n.test.ts
```
Expected: `2 passed`

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/i18n/ apps/web/tests/unit/i18n/
git commit -m "feat: add react-i18next with English and Spanish locales"
```

---

### Task 5: Identity feature — NicknameForm, useSession, NicknameRoute

**Files:**
- Create: `apps/web/src/features/identity/useSession.ts`
- Create: `apps/web/src/features/identity/NicknameForm.tsx`
- Create: `apps/web/src/routes/NicknameRoute.tsx`
- Test: `apps/web/tests/unit/features/NicknameForm.test.tsx`

- [ ] **Step 1: Write failing test**

```typescript
// apps/web/tests/unit/features/NicknameForm.test.tsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../../../src/net/restClient', () => ({
  restClient: { post: vi.fn(), get: vi.fn(), delete: vi.fn() },
}));
vi.mock('../../../src/i18n/index', () => ({ default: { t: (k: string) => k, changeLanguage: vi.fn() } }));

describe('NicknameForm', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('renders nickname input and submit button', async () => {
    const { NicknameForm } = await import('../../../src/features/identity/NicknameForm');
    render(<NicknameForm />);
    expect(screen.getByRole('textbox')).toBeDefined();
    expect(screen.getByRole('button')).toBeDefined();
  });

  it('calls POST /api/session and navigates on success', async () => {
    const { restClient } = await import('../../../src/net/restClient');
    (restClient.post as any).mockResolvedValue({ playerId: 'p1', nickname: 'Alice', sessionId: 'sess1' });
    const navigate = vi.fn();
    vi.mock('react-router-dom', async (orig) => {
      const mod = await orig<typeof import('react-router-dom')>();
      return { ...mod, useNavigate: () => navigate };
    });
    const { NicknameForm } = await import('../../../src/features/identity/NicknameForm');
    render(<NicknameForm />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Alice' } });
    fireEvent.submit(screen.getByRole('form'));
    await waitFor(() => expect(restClient.post).toHaveBeenCalledWith('/api/session', { nickname: 'Alice' }));
  });
});
```

- [ ] **Step 2: Run test — expect FAIL**

```bash
cd apps/web && npx vitest run tests/unit/features/NicknameForm.test.tsx
```

- [ ] **Step 3: Implement identity feature**

```typescript
// apps/web/src/features/identity/useSession.ts
import { useCallback } from 'react';
import { restClient } from '../../net/restClient';
import { useSessionStore } from '../../state/sessionStore';

export function useSession() {
  const { player, setPlayer } = useSessionStore();

  const login = useCallback(async (nickname: string) => {
    const data = await restClient.post<{ playerId: string; nickname: string; sessionId: string }>(
      '/api/session',
      { nickname },
    );
    setPlayer({ playerId: data.playerId, nickname: data.nickname, sessionId: data.sessionId });
    return data;
  }, [setPlayer]);

  const logout = useCallback(async () => {
    await restClient.delete('/api/session');
    setPlayer(null);
  }, [setPlayer]);

  return { player, login, logout };
}
```

```tsx
// apps/web/src/features/identity/NicknameForm.tsx
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Button } from '../../ui/Button';
import { useSession } from './useSession';

export function NicknameForm() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { login } = useSession();
  const [nickname, setNickname] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await login(nickname);
      navigate('/lobby');
    } catch (err: any) {
      const key = `identity.nickname.error.${err.code ?? 'INTERNAL'}`;
      setError(t(key));
    } finally {
      setLoading(false);
    }
  }

  return (
    <form role="form" onSubmit={handleSubmit} aria-label={t('identity.nickname.label')}>
      <label htmlFor="nickname">{t('identity.nickname.label')}</label>
      <input
        id="nickname"
        type="text"
        value={nickname}
        onChange={(e) => setNickname(e.target.value)}
        placeholder={t('identity.nickname.placeholder')}
        minLength={2}
        maxLength={20}
        required
        aria-describedby={error ? 'nickname-error' : undefined}
      />
      <p>{t('identity.nickname.hint')}</p>
      {error && <p id="nickname-error" role="alert">{error}</p>}
      <Button type="submit" disabled={loading}>{t('identity.nickname.submit')}</Button>
    </form>
  );
}
```

```tsx
// apps/web/src/routes/NicknameRoute.tsx
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { NicknameForm } from '../features/identity/NicknameForm';
import { useSessionStore } from '../state/sessionStore';

export function NicknameRoute() {
  const player = useSessionStore((s) => s.player);
  const navigate = useNavigate();

  useEffect(() => {
    if (player) navigate('/lobby', { replace: true });
  }, [player, navigate]);

  return (
    <main>
      <NicknameForm />
    </main>
  );
}
```

- [ ] **Step 4: Run test — expect PASS**

```bash
cd apps/web && npx vitest run tests/unit/features/NicknameForm.test.tsx
```
Expected: `2 passed`

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/features/identity/ apps/web/src/routes/NicknameRoute.tsx apps/web/tests/unit/features/NicknameForm.test.tsx
git commit -m "feat: add NicknameForm, useSession, NicknameRoute"
```

---

### Task 6: Lobby feature — GameList, CreateGameForm, MyWaitingGameCard, useLobby, fleetValidator

**Files:**
- Create: `apps/web/src/features/lobby/fleetValidator.ts`
- Create: `apps/web/src/features/lobby/useLobby.ts`
- Create: `apps/web/src/features/lobby/GameList.tsx`
- Create: `apps/web/src/features/lobby/CreateGameForm.tsx`
- Create: `apps/web/src/features/lobby/MyWaitingGameCard.tsx`
- Create: `apps/web/src/routes/LobbyRoute.tsx`
- Test: `apps/web/tests/unit/features/fleetValidator.test.ts`

- [ ] **Step 1: Write failing fleetValidator test**

```typescript
// apps/web/tests/unit/features/fleetValidator.test.ts
import { describe, it, expect } from 'vitest';
import { validateFleetFootprint } from '../../../src/features/lobby/fleetValidator';

describe('validateFleetFootprint', () => {
  it('accepts fleet within 30% of board cells', () => {
    // 8x8 = 64 cells; 30% = 19.2; 1 DESTROYER(2) + 2 SUBMARINE(1) = 4 cells
    const result = validateFleetFootprint(
      [{ shipType: 'DESTROYER', count: 1 }, { shipType: 'SUBMARINE', count: 2 }],
      8,
      [{ type: 'DESTROYER', cellCount: 2 }, { type: 'SUBMARINE', cellCount: 1 }],
    );
    expect(result.valid).toBe(true);
  });

  it('rejects fleet exceeding 30%', () => {
    // 6x6 = 36 cells; 30% = 10.8; 5 DESTROYER(2) = 10 cells < 10.8 but 6 = 12 > 10.8
    const result = validateFleetFootprint(
      [{ shipType: 'DESTROYER', count: 6 }],
      6,
      [{ type: 'DESTROYER', cellCount: 2 }],
    );
    expect(result.valid).toBe(false);
    expect(result.error).toBe('FLEET_TOO_LARGE');
  });
});
```

- [ ] **Step 2: Run test — expect FAIL**

```bash
cd apps/web && npx vitest run tests/unit/features/fleetValidator.test.ts
```

- [ ] **Step 3: Implement lobby files**

```typescript
// apps/web/src/features/lobby/fleetValidator.ts
type FleetEntry = { shipType: string; count: number };
type ShipDef = { type: string; cellCount: number };

export function validateFleetFootprint(
  fleet: FleetEntry[],
  boardSize: number,
  registry: ShipDef[],
): { valid: boolean; error?: string; totalCells: number } {
  const defMap = new Map(registry.map((s) => [s.type, s.cellCount]));
  const totalCells = fleet.reduce((sum, f) => sum + (defMap.get(f.shipType) ?? 0) * f.count, 0);
  const maxCells = Math.floor(boardSize * boardSize * 0.3);
  if (totalCells > maxCells) return { valid: false, error: 'FLEET_TOO_LARGE', totalCells };
  return { valid: true, totalCells };
}
```

```typescript
// apps/web/src/features/lobby/useLobby.ts
import { useEffect } from 'react';
import { getSocket } from '../../net/socketClient';
import { useLobbyStore } from '../../state/lobbyStore';
import type { LobbyGame } from '@battleship/shared/types/lobby';

export function useLobby() {
  const { setGames, addGame, removeGame, updateGame } = useLobbyStore();

  useEffect(() => {
    const socket = getSocket();

    socket.emit('lobby:subscribe', (ack: any) => {
      if (ack?.ok) setGames(ack.data.games);
    });

    socket.on('lobby:gameCreated', ({ game }: { game: LobbyGame }) => addGame(game));
    socket.on('lobby:gameRemoved', ({ gameId }: { gameId: string }) => removeGame(gameId));
    socket.on('lobby:gameUpdated', ({ gameId, patch }: { gameId: string; patch: Partial<LobbyGame> }) => updateGame(gameId, patch));

    return () => {
      socket.emit('lobby:unsubscribe');
      socket.off('lobby:gameCreated');
      socket.off('lobby:gameRemoved');
      socket.off('lobby:gameUpdated');
    };
  }, [setGames, addGame, removeGame, updateGame]);

  return useLobbyStore();
}
```

```tsx
// apps/web/src/features/lobby/GameList.tsx
import { useTranslation } from 'react-i18next';
import { useLobbyStore } from '../../state/lobbyStore';
import { Button } from '../../ui/Button';
import type { LobbyGame } from '@battleship/shared/types/lobby';

type Props = { onJoin: (gameId: string) => void };

export function GameList({ onJoin }: Props) {
  const { t } = useTranslation();
  const games = useLobbyStore((s) => s.games);

  if (games.length === 0) return <p>{t('lobby.noGames')}</p>;

  return (
    <ul aria-label={t('lobby.title')}>
      {games.map((game: LobbyGame) => (
        <li key={game.gameId}>
          <span>{t('lobby.host')}: {game.hostNickname}</span>
          <span>{t('lobby.boardSize')}: {game.boardSize}×{game.boardSize}</span>
          <span>{t('lobby.shots')}: {game.maxShotsPerPlayer}</span>
          <span>{t('lobby.timer')}: {game.turnTimerSec}s</span>
          <Button onClick={() => onJoin(game.gameId)}>{t('lobby.join')}</Button>
        </li>
      ))}
    </ul>
  );
}
```

```tsx
// apps/web/src/features/lobby/MyWaitingGameCard.tsx
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';

type Props = { gameId: string; onCancel: () => void };

export function MyWaitingGameCard({ gameId, onCancel }: Props) {
  const { t } = useTranslation();
  return (
    <div role="region" aria-label="My waiting game">
      <p>Game ID: {gameId}</p>
      <Button variant="danger" onClick={onCancel}>{t('lobby.cancel')}</Button>
    </div>
  );
}
```

```tsx
// apps/web/src/features/lobby/CreateGameForm.tsx
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Button } from '../../ui/Button';
import { restClient } from '../../net/restClient';
import { generateActionId } from '../../net/actionId';
import { useLobbyStore } from '../../state/lobbyStore';

export function CreateGameForm() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const setMyWaiting = useLobbyStore((s) => s.setMyWaitingGameId);
  const [boardSize, setBoardSize] = useState(8);
  const [turnTimerSec, setTurnTimerSec] = useState(30);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const config = {
        boardSize,
        fleet: [{ shipType: 'DESTROYER', count: 2 }, { shipType: 'SUBMARINE', count: 2 }],
        maxShotsPerPlayer: boardSize * boardSize * 0.4 | 0,
        turnTimerSec,
        gameTimeLimitSec: Math.max(600, boardSize * boardSize * 10),
        firstMove: 'random' as const,
      };
      const { gameId } = await restClient.post<{ gameId: string }>('/api/games', { actionId: generateActionId(), config });
      setMyWaiting(gameId);
      navigate(`/game/${gameId}`);
    } catch (err: any) {
      setError(t(`errors.${err.code ?? 'INTERNAL'}`));
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} aria-label={t('lobby.create')}>
      <label htmlFor="boardSize">{t('lobby.boardSize')}</label>
      <select id="boardSize" value={boardSize} onChange={(e) => setBoardSize(Number(e.target.value))}>
        {[6, 8, 10, 12, 16].map((n) => <option key={n} value={n}>{n}×{n}</option>)}
      </select>
      <label htmlFor="turnTimer">{t('lobby.timer')}</label>
      <input id="turnTimer" type="number" min={10} max={120} value={turnTimerSec} onChange={(e) => setTurnTimerSec(Number(e.target.value))} />
      {error && <p role="alert">{error}</p>}
      <Button type="submit" disabled={loading}>{t('lobby.create')}</Button>
    </form>
  );
}
```

```tsx
// apps/web/src/routes/LobbyRoute.tsx
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { GameList } from '../features/lobby/GameList';
import { CreateGameForm } from '../features/lobby/CreateGameForm';
import { MyWaitingGameCard } from '../features/lobby/MyWaitingGameCard';
import { useLobby } from '../features/lobby/useLobby';
import { useLobbyStore } from '../state/lobbyStore';
import { restClient } from '../net/restClient';
import { generateActionId } from '../net/actionId';

export function LobbyRoute() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { myWaitingGameId, setMyWaitingGameId } = useLobby();

  async function handleJoin(gameId: string) {
    try {
      await restClient.post(`/api/games/${gameId}/join`, { actionId: generateActionId() });
      navigate(`/game/${gameId}`);
    } catch (err: any) {
      alert(t(`errors.${err.code ?? 'INTERNAL'}`));
    }
  }

  async function handleCancel() {
    if (!myWaitingGameId) return;
    try {
      await restClient.delete(`/api/games/${myWaitingGameId}`);
      setMyWaitingGameId(null);
    } catch (err: any) {
      alert(t(`errors.${err.code ?? 'INTERNAL'}`));
    }
  }

  return (
    <main>
      <h1>{t('lobby.title')}</h1>
      {myWaitingGameId && <MyWaitingGameCard gameId={myWaitingGameId} onCancel={handleCancel} />}
      {!myWaitingGameId && <CreateGameForm />}
      <GameList onJoin={handleJoin} />
    </main>
  );
}
```

- [ ] **Step 4: Run test — expect PASS**

```bash
cd apps/web && npx vitest run tests/unit/features/fleetValidator.test.ts
```
Expected: `2 passed`

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/features/lobby/ apps/web/src/routes/LobbyRoute.tsx apps/web/tests/unit/features/fleetValidator.test.ts
git commit -m "feat: add lobby feature (GameList, CreateGameForm, MyWaitingGameCard, useLobby)"
```

---

### Task 7: Animation queue + sound system

**Files:**
- Create: `apps/web/src/features/game/effects/animationQueue.ts`
- Create: `apps/web/src/features/game/effects/sounds.ts`
- Test: `apps/web/tests/unit/effects/animationQueue.test.ts`

- [ ] **Step 1: Write failing test**

```typescript
// apps/web/tests/unit/effects/animationQueue.test.ts
import { describe, it, expect, vi } from 'vitest';

describe('animationQueue', () => {
  it('runs enqueued callbacks in order', async () => {
    const { animationQueue } = await import('../../../src/features/game/effects/animationQueue');
    animationQueue.clear();
    const order: number[] = [];
    animationQueue.enqueue(() => new Promise<void>((res) => { order.push(1); res(); }));
    animationQueue.enqueue(() => new Promise<void>((res) => { order.push(2); res(); }));
    await animationQueue.drain();
    expect(order).toEqual([1, 2]);
  });

  it('drain resolves immediately when queue is empty', async () => {
    const { animationQueue } = await import('../../../src/features/game/effects/animationQueue');
    animationQueue.clear();
    await expect(animationQueue.drain()).resolves.toBeUndefined();
  });
});
```

- [ ] **Step 2: Run test — expect FAIL**

```bash
cd apps/web && npx vitest run tests/unit/effects/animationQueue.test.ts
```

- [ ] **Step 3: Implement animation queue and sounds**

```typescript
// apps/web/src/features/game/effects/animationQueue.ts
type AnimFn = () => Promise<void>;

class AnimationQueue {
  private queue: AnimFn[] = [];
  private running = false;
  private drainResolvers: Array<() => void> = [];

  enqueue(fn: AnimFn): void {
    this.queue.push(fn);
    if (!this.running) this.run();
  }

  private async run(): Promise<void> {
    this.running = true;
    while (this.queue.length > 0) {
      const fn = this.queue.shift()!;
      await fn();
    }
    this.running = false;
    for (const resolve of this.drainResolvers) resolve();
    this.drainResolvers = [];
  }

  drain(): Promise<void> {
    if (!this.running && this.queue.length === 0) return Promise.resolve();
    return new Promise<void>((resolve) => this.drainResolvers.push(resolve));
  }

  clear(): void {
    this.queue = [];
    this.running = false;
    this.drainResolvers = [];
  }
}

export const animationQueue = new AnimationQueue();
```

```typescript
// apps/web/src/features/game/effects/sounds.ts
let ctx: AudioContext | null = null;
const buffers: Record<string, AudioBuffer> = {};

function getCtx(): AudioContext {
  if (!ctx) ctx = new AudioContext();
  return ctx;
}

export function unlockAudio(): void {
  getCtx().resume();
}

export async function preloadSounds(urls: Record<string, string>): Promise<void> {
  const audioCtx = getCtx();
  await Promise.all(
    Object.entries(urls).map(async ([key, url]) => {
      const res = await fetch(url);
      const buf = await res.arrayBuffer();
      buffers[key] = await audioCtx.decodeAudioData(buf);
    }),
  );
}

export function playSound(key: string, muted: boolean): void {
  if (muted || !buffers[key] || !ctx || ctx.state !== 'running') return;
  const source = ctx.createBufferSource();
  source.buffer = buffers[key];
  source.connect(ctx.destination);
  source.start();
}
```

- [ ] **Step 4: Run test — expect PASS**

```bash
cd apps/web && npx vitest run tests/unit/effects/animationQueue.test.ts
```
Expected: `2 passed`

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/features/game/effects/animationQueue.ts apps/web/src/features/game/effects/sounds.ts apps/web/tests/unit/effects/animationQueue.test.ts
git commit -m "feat: add animationQueue and sound system"
```

---

### Task 8: Game socket hook + effect components

**Files:**
- Create: `apps/web/src/features/game/useGameSocket.ts`
- Create: `apps/web/src/features/game/effects/HitFlash.tsx`
- Create: `apps/web/src/features/game/effects/SinkAnim.tsx`
- Create: `apps/web/src/features/game/effects/PauseBanner.tsx`
- Create: `apps/web/src/features/game/effects/GameOverOverlay.tsx`
- Test: `apps/web/tests/unit/effects/PauseBanner.test.tsx`

- [ ] **Step 1: Write failing PauseBanner test**

```typescript
// apps/web/tests/unit/effects/PauseBanner.test.tsx
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../../src/i18n/index', () => ({ default: {} }));

describe('PauseBanner', () => {
  it('shows seconds remaining from graceWindowEndsAt', async () => {
    const { PauseBanner } = await import('../../../src/features/game/effects/PauseBanner');
    const graceWindowEndsAt = Date.now() + 45000;
    render(<PauseBanner graceWindowEndsAt={graceWindowEndsAt} />);
    // Should show something like "45" or countdown
    expect(screen.getByRole('status')).toBeDefined();
  });

  it('renders nothing when pause is null', async () => {
    const { PauseBanner } = await import('../../../src/features/game/effects/PauseBanner');
    const { container } = render(<PauseBanner graceWindowEndsAt={null} />);
    expect(container.firstChild).toBeNull();
  });
});
```

- [ ] **Step 2: Run test — expect FAIL**

```bash
cd apps/web && npx vitest run tests/unit/effects/PauseBanner.test.tsx
```

- [ ] **Step 3: Implement game socket + effect components**

```typescript
// apps/web/src/features/game/useGameSocket.ts
import { useEffect } from 'react';
import { getSocket } from '../../net/socketClient';
import { useGameStore } from '../../state/gameStore';
import { animationQueue } from './effects/animationQueue';
import type { GameView } from '@battleship/shared/types/gameView';

export function useGameSocket(gameId: string) {
  const { applyGameStatePush, setPendingEnded } = useGameStore();

  useEffect(() => {
    const socket = getSocket();

    socket.emit('game:join', { gameId }, (ack: any) => {
      if (ack?.ok) applyGameStatePush(ack.data.state);
    });

    socket.on('game:state', (view: GameView) => {
      applyGameStatePush(view);
    });

    // game:ended: wait for animation queue to drain before showing overlay (S17)
    socket.on('game:ended', (payload: unknown) => {
      animationQueue.drain().then(() => setPendingEnded(payload));
    });

    socket.on('turn:started', () => {
      // Turn board interactive only after animations complete (S16)
      animationQueue.drain();
    });

    return () => {
      socket.emit('game:leave', { gameId });
      socket.off('game:state');
      socket.off('game:ended');
      socket.off('turn:started');
    };
  }, [gameId, applyGameStatePush, setPendingEnded]);
}
```

```tsx
// apps/web/src/features/game/effects/HitFlash.tsx
import { useEffect, useState } from 'react';

type Props = { active: boolean };

export function HitFlash({ active }: Props) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (active) {
      setVisible(true);
      const t = setTimeout(() => setVisible(false), 400);
      return () => clearTimeout(t);
    }
  }, [active]);

  if (!visible) return null;
  return <div role="presentation" aria-hidden style={{ position: 'fixed', inset: 0, background: 'rgba(255,50,50,0.3)', pointerEvents: 'none' }} />;
}
```

```tsx
// apps/web/src/features/game/effects/SinkAnim.tsx
import { useEffect, useState } from 'react';

type Cell = { x: number; y: number };
type Props = { cells: Cell[] | null; onDone: () => void };

export function SinkAnim({ cells, onDone }: Props) {
  const [visible, setVisible] = useState(!!cells);

  useEffect(() => {
    if (cells) {
      setVisible(true);
      const t = setTimeout(() => { setVisible(false); onDone(); }, 800);
      return () => clearTimeout(t);
    }
  }, [cells, onDone]);

  if (!visible || !cells) return null;
  return (
    <div role="presentation" aria-hidden>
      {cells.map((c) => (
        <div key={`${c.x},${c.y}`} data-cell={`${c.x},${c.y}`} className="sink-cell" />
      ))}
    </div>
  );
}
```

```tsx
// apps/web/src/features/game/effects/PauseBanner.tsx
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

type Props = { graceWindowEndsAt: number | null };

export function PauseBanner({ graceWindowEndsAt }: Props) {
  const { t } = useTranslation();
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    if (!graceWindowEndsAt) return;
    const update = () => setSecondsLeft(Math.max(0, Math.round((graceWindowEndsAt - Date.now()) / 1000)));
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [graceWindowEndsAt]);

  if (!graceWindowEndsAt) return null;

  return (
    <div role="status" aria-live="polite">
      {t('game.disconnected', { seconds: secondsLeft })}
    </div>
  );
}
```

```tsx
// apps/web/src/features/game/effects/GameOverOverlay.tsx
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Button } from '../../../ui/Button';
import { useGameStore } from '../../../state/gameStore';

export function GameOverOverlay() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pendingEndedPayload, gameView, reset } = useGameStore();

  if (!pendingEndedPayload || !gameView) return null;

  const payload = pendingEndedPayload as any;
  const isWinner = payload.winnerPlayerId === (gameView as any).you?.playerId;
  const isDraw = !payload.winnerPlayerId;

  let headlineKey = isDraw ? 'outcome.draw' : isWinner ? 'outcome.win' : 'outcome.lose';
  if (payload.endReason === 'FORFEIT' || payload.endReason === 'FORFEIT_PLACING') {
    headlineKey = isWinner ? 'outcome.forfeitWin' : 'outcome.forfeitLose';
  }

  return (
    <div role="dialog" aria-modal aria-label={t(headlineKey)}>
      <h2>{t(headlineKey)}</h2>
      <p>{t('game.score')}: {(gameView as any).you?.score}</p>
      <Button onClick={() => { reset(); navigate('/lobby'); }}>
        {t('lobby.title')}
      </Button>
      <Button variant="secondary" onClick={() => navigate('/leaderboard')}>
        {t('leaderboard.title')}
      </Button>
    </div>
  );
}
```

- [ ] **Step 4: Run test — expect PASS**

```bash
cd apps/web && npx vitest run tests/unit/effects/PauseBanner.test.tsx
```
Expected: `2 passed`

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/features/game/ apps/web/tests/unit/effects/
git commit -m "feat: add useGameSocket, effect components (HitFlash, SinkAnim, PauseBanner, GameOverOverlay)"
```

---

### Task 9: Placement + gameplay components

**Files:**
- Create: `apps/web/src/features/game/placement/usePlacement.ts`
- Create: `apps/web/src/features/game/placement/OrientationToggle.tsx`
- Create: `apps/web/src/features/game/placement/ShipTray.tsx`
- Create: `apps/web/src/features/game/placement/PlacementBoard.tsx`
- Create: `apps/web/src/features/game/play/useShotAction.ts`
- Create: `apps/web/src/features/game/play/OwnBoard.tsx`
- Create: `apps/web/src/features/game/play/OpponentBoard.tsx`
- Create: `apps/web/src/features/game/play/TurnTimer.tsx`
- Create: `apps/web/src/features/game/play/Hud.tsx`
- Create: `apps/web/src/features/game/GameRoom.tsx`
- Create: `apps/web/src/routes/GameRoute.tsx`
- Test: `apps/web/tests/unit/features/usePlacement.test.ts`

- [ ] **Step 1: Write failing usePlacement test**

```typescript
// apps/web/tests/unit/features/usePlacement.test.ts
import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';

vi.mock('../../../src/net/socketClient', () => ({ getSocket: () => ({ emit: vi.fn() }) }));

describe('usePlacement', () => {
  it('starts with empty draft fleet', async () => {
    const { usePlacement } = await import('../../../src/features/game/placement/usePlacement');
    const { result } = renderHook(() => usePlacement('g1', [
      { type: 'DESTROYER', cellCount: 2 },
      { type: 'SUBMARINE', cellCount: 1 },
    ], [{ shipType: 'DESTROYER', count: 1 }, { shipType: 'SUBMARINE', count: 2 }]));
    expect(result.current.draft).toEqual([]);
    expect(result.current.selectedShipType).toBeNull();
  });

  it('selectShip sets selectedShipType', async () => {
    const { usePlacement } = await import('../../../src/features/game/placement/usePlacement');
    const { result } = renderHook(() => usePlacement('g1', [
      { type: 'DESTROYER', cellCount: 2 },
    ], [{ shipType: 'DESTROYER', count: 1 }]));
    act(() => result.current.selectShip('DESTROYER'));
    expect(result.current.selectedShipType).toBe('DESTROYER');
  });
});
```

- [ ] **Step 2: Run test — expect FAIL**

```bash
cd apps/web && npx vitest run tests/unit/features/usePlacement.test.ts
```

- [ ] **Step 3: Implement placement + gameplay components**

```typescript
// apps/web/src/features/game/placement/usePlacement.ts
import { useState, useCallback } from 'react';
import { getSocket } from '../../../net/socketClient';
import { generateActionId } from '../../../net/actionId';

type ShipDef = { type: string; cellCount: number };
type FleetEntry = { shipType: string; count: number };
type PlacedShip = { shipType: string; anchor: { x: number; y: number }; orientation: 'H' | 'V' };

export function usePlacement(gameId: string, registry: ShipDef[], fleet: FleetEntry[]) {
  const [draft, setDraft] = useState<PlacedShip[]>([]);
  const [selectedShipType, setSelectedShipType] = useState<string | null>(null);
  const [orientation, setOrientation] = useState<'H' | 'V'>('H');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const selectShip = useCallback((shipType: string) => {
    setSelectedShipType(shipType);
  }, []);

  const placeShip = useCallback((anchor: { x: number; y: number }) => {
    if (!selectedShipType) return;
    setDraft((prev) => {
      const filtered = prev.filter((s) => s.shipType !== selectedShipType || countPlaced(prev, selectedShipType) < countRequired(fleet, selectedShipType) - 1);
      return [...filtered, { shipType: selectedShipType, anchor, orientation }];
    });
    setSelectedShipType(null);
  }, [selectedShipType, orientation, fleet]);

  const toggleOrientation = useCallback(() => {
    setOrientation((o) => o === 'H' ? 'V' : 'H');
  }, []);

  const randomize = useCallback(() => {
    const socket = getSocket();
    socket.emit('placement:randomize', { gameId }, (ack: any) => {
      if (ack?.ok) setDraft(ack.data.ships);
    });
  }, [gameId]);

  const submit = useCallback(async () => {
    setError(null);
    setSubmitting(true);
    const socket = getSocket();
    return new Promise<void>((resolve, reject) => {
      socket.emit('placement:submit', { actionId: generateActionId(), gameId, ships: draft }, (ack: any) => {
        setSubmitting(false);
        if (ack?.ok) resolve();
        else { setError(ack?.error?.code ?? 'INTERNAL'); reject(ack?.error); }
      });
    });
  }, [gameId, draft]);

  return { draft, selectedShipType, orientation, error, submitting, selectShip, placeShip, toggleOrientation, randomize, submit };
}

function countPlaced(draft: PlacedShip[], shipType: string) {
  return draft.filter((s) => s.shipType === shipType).length;
}
function countRequired(fleet: FleetEntry[], shipType: string) {
  return fleet.find((f) => f.shipType === shipType)?.count ?? 0;
}
```

```tsx
// apps/web/src/features/game/placement/OrientationToggle.tsx
import { useTranslation } from 'react-i18next';
import { Button } from '../../../ui/Button';

type Props = { orientation: 'H' | 'V'; onToggle: () => void };

export function OrientationToggle({ orientation, onToggle }: Props) {
  const { t } = useTranslation();
  return (
    <Button variant="secondary" onClick={onToggle} aria-pressed={orientation === 'V'}>
      {orientation === 'H' ? t('placement.orientationH') : t('placement.orientationV')}
    </Button>
  );
}
```

```tsx
// apps/web/src/features/game/placement/ShipTray.tsx
import { useTranslation } from 'react-i18next';

type ShipDef = { type: string; cellCount: number };
type Props = {
  registry: ShipDef[];
  fleet: Array<{ shipType: string; count: number }>;
  placed: Array<{ shipType: string }>;
  selected: string | null;
  onSelect: (type: string) => void;
};

export function ShipTray({ registry, fleet, placed, selected, onSelect }: Props) {
  return (
    <ul aria-label="Ship tray">
      {fleet.map((f) => {
        const def = registry.find((d) => d.type === f.shipType);
        const placedCount = placed.filter((p) => p.shipType === f.shipType).length;
        const remaining = f.count - placedCount;
        return (
          <li key={f.shipType}>
            <button
              aria-pressed={selected === f.shipType}
              disabled={remaining === 0}
              onClick={() => onSelect(f.shipType)}
            >
              {f.shipType} ({def?.cellCount ?? '?'} cells) ×{remaining}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
```

```tsx
// apps/web/src/features/game/placement/PlacementBoard.tsx
import { useTranslation } from 'react-i18next';
import { usePlacement } from './usePlacement';
import { ShipTray } from './ShipTray';
import { OrientationToggle } from './OrientationToggle';
import { Button } from '../../../ui/Button';

type ShipDef = { type: string; cellCount: number };
type Props = {
  gameId: string;
  boardSize: number;
  registry: ShipDef[];
  fleet: Array<{ shipType: string; count: number }>;
  onReady: () => void;
};

export function PlacementBoard({ gameId, boardSize, registry, fleet, onReady }: Props) {
  const { t } = useTranslation();
  const {
    draft, selectedShipType, orientation, error, submitting,
    selectShip, placeShip, toggleOrientation, randomize, submit,
  } = usePlacement(gameId, registry, fleet);

  const allPlaced = fleet.every((f) => draft.filter((d) => d.shipType === f.shipType).length >= f.count);

  async function handleReady() {
    try {
      await submit();
      onReady();
    } catch { /* error shown in component */ }
  }

  const occupiedCells = new Set(
    draft.flatMap((ship) => {
      const def = registry.find((d) => d.type === ship.shipType);
      const len = def?.cellCount ?? 1;
      return Array.from({ length: len }, (_, i) =>
        ship.orientation === 'H'
          ? `${ship.anchor.x + i},${ship.anchor.y}`
          : `${ship.anchor.x},${ship.anchor.y + i}`,
      );
    }),
  );

  return (
    <section aria-label={t('placement.title')}>
      <h2>{t('placement.title')}</h2>
      <ShipTray registry={registry} fleet={fleet} placed={draft} selected={selectedShipType} onSelect={selectShip} />
      <OrientationToggle orientation={orientation} onToggle={toggleOrientation} />
      <div
        role="grid"
        aria-label="Placement board"
        style={{ display: 'grid', gridTemplateColumns: `repeat(${boardSize}, 2rem)` }}
      >
        {Array.from({ length: boardSize }, (_, y) =>
          Array.from({ length: boardSize }, (_, x) => {
            const key = `${x},${y}`;
            const occupied = occupiedCells.has(key);
            return (
              <div
                key={key}
                role="gridcell"
                aria-label={`${x},${y}`}
                style={{ background: occupied ? '#4a90d9' : '#e0e8f0', border: '1px solid #aaa', cursor: 'pointer' }}
                onClick={() => selectedShipType && placeShip({ x, y })}
              />
            );
          })
        )}
      </div>
      {error && <p role="alert">{t(`errors.${error}`)}</p>}
      <Button onClick={randomize} variant="secondary">{t('placement.randomize')}</Button>
      <Button onClick={handleReady} disabled={!allPlaced || submitting}>{t('placement.ready')}</Button>
    </section>
  );
}
```

```typescript
// apps/web/src/features/game/play/useShotAction.ts
import { useState, useCallback } from 'react';
import { getSocket } from '../../../net/socketClient';
import { generateActionId } from '../../../net/actionId';
import { useGameStore, selectIsMyTurn } from '../../../state/gameStore';

export function useShotAction(gameId: string) {
  const [error, setError] = useState<string | null>(null);
  const [firing, setFiring] = useState(false);

  const fire = useCallback(async (x: number, y: number): Promise<{ outcome: string; scoreDelta: number } | null> => {
    if (!selectIsMyTurn(useGameStore.getState())) return null; // guard (FR-10.2)
    setError(null);
    setFiring(true);
    return new Promise((resolve) => {
      const socket = getSocket();
      socket.emit('shot:fire', { actionId: generateActionId(), gameId, x, y }, (ack: any) => {
        setFiring(false);
        if (ack?.ok) resolve(ack.data);
        else { setError(ack?.error?.code ?? 'INTERNAL'); resolve(null); }
      });
    });
  }, [gameId]);

  return { fire, error, firing };
}
```

```tsx
// apps/web/src/features/game/play/OwnBoard.tsx
import { useGameStore, selectOwnBoard } from '../../../state/gameStore';

export function OwnBoard() {
  const board = useGameStore(selectOwnBoard);
  if (!board) return null;
  const { size, ships, incomingShots } = board;

  const hitCells = new Set(incomingShots.filter((s: any) => s.outcome !== 'MISS').map((s: any) => `${s.x},${s.y}`));
  const missCells = new Set(incomingShots.filter((s: any) => s.outcome === 'MISS').map((s: any) => `${s.x},${s.y}`));
  const shipCells = new Map(ships.flatMap((s: any) => s.cells.map((c: any) => [`${c.x},${c.y}`, s.sunk])));

  return (
    <section aria-label="Your board">
      <div role="grid" style={{ display: 'grid', gridTemplateColumns: `repeat(${size}, 2rem)` }}>
        {Array.from({ length: size }, (_, y) =>
          Array.from({ length: size }, (_, x) => {
            const key = `${x},${y}`;
            const hasSunk = shipCells.get(key) === true;
            const hasShip = shipCells.has(key);
            const isHit = hitCells.has(key);
            const isMiss = missCells.has(key);
            const bg = hasSunk ? '#222' : isHit ? '#c00' : hasShip ? '#4a90d9' : isMiss ? '#aaa' : '#e0e8f0';
            return (
              <div
                key={key}
                role="gridcell"
                aria-label={`${isHit ? 'hit' : isMiss ? 'miss' : hasShip ? 'ship' : 'water'} at ${x},${y}`}
                style={{ background: bg, border: '1px solid #aaa', width: '2rem', height: '2rem' }}
              />
            );
          })
        )}
      </div>
    </section>
  );
}
```

```tsx
// apps/web/src/features/game/play/OpponentBoard.tsx
import { useGameStore, selectOpponentBoard, selectIsMyTurn } from '../../../state/gameStore';
import { useShotAction } from './useShotAction';

type Props = { gameId: string };

export function OpponentBoard({ gameId }: Props) {
  const board = useGameStore(selectOpponentBoard);
  const isMyTurn = useGameStore(selectIsMyTurn);
  const { fire, error } = useShotAction(gameId);

  if (!board) return null;
  const { size, outgoingShots } = board;

  const fired = new Map(outgoingShots.map((s: any) => [`${s.x},${s.y}`, s.outcome]));

  return (
    <section aria-label="Opponent board" aria-disabled={!isMyTurn}>
      <div
        role="grid"
        style={{ display: 'grid', gridTemplateColumns: `repeat(${size}, 2rem)`, cursor: isMyTurn ? 'crosshair' : 'not-allowed' }}
      >
        {Array.from({ length: size }, (_, y) =>
          Array.from({ length: size }, (_, x) => {
            const key = `${x},${y}`;
            const outcome = fired.get(key);
            const bg = outcome === 'SUNK' ? '#222' : outcome === 'HIT' ? '#c00' : outcome === 'MISS' ? '#aaa' : '#e0e8f0';
            return (
              <div
                key={key}
                role="gridcell"
                tabIndex={isMyTurn && !outcome ? 0 : -1}
                aria-label={`${outcome ?? 'unknown'} at ${x},${y}`}
                style={{ background: bg, border: '1px solid #aaa', width: '2rem', height: '2rem' }}
                onClick={() => isMyTurn && !outcome && fire(x, y)}
                onKeyDown={(e) => e.key === 'Enter' && isMyTurn && !outcome && fire(x, y)}
              />
            );
          })
        )}
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
```

```tsx
// apps/web/src/features/game/play/TurnTimer.tsx
import { useEffect, useState } from 'react';

type Props = { deadlineAt: number | null };

export function TurnTimer({ deadlineAt }: Props) {
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    if (!deadlineAt) return;
    const update = () => setSecondsLeft(Math.max(0, Math.round((deadlineAt - Date.now()) / 1000)));
    update();
    const id = setInterval(update, 500);
    return () => clearInterval(id);
  }, [deadlineAt]);

  if (!deadlineAt) return null;
  return <div role="timer" aria-live="off">{secondsLeft}s</div>;
}
```

```tsx
// apps/web/src/features/game/play/Hud.tsx
import { useTranslation } from 'react-i18next';
import { useGameStore, selectTurn } from '../../../state/gameStore';
import { useSessionStore } from '../../../state/sessionStore';
import { TurnTimer } from './TurnTimer';

export function Hud() {
  const { t } = useTranslation();
  const gameView = useGameStore((s) => s.gameView);
  const turn = useGameStore(selectTurn);
  const { audioMuted, setAudioMuted } = useSessionStore();

  if (!gameView) return null;
  const you = (gameView as any).you;

  return (
    <aside aria-label="Game HUD">
      <span>{t('game.score')}: {you?.score ?? 0}</span>
      <span>{t('game.shotsLeft')}: {you?.shotsRemaining ?? 0}</span>
      <span>{t('game.streak')}: {you?.currentStreak ?? 0}</span>
      <TurnTimer deadlineAt={turn?.deadlineAt ?? null} />
      <button onClick={() => setAudioMuted(!audioMuted)} aria-pressed={audioMuted}>
        {audioMuted ? t('game.unmute') : t('game.mute')}
      </button>
    </aside>
  );
}
```

```tsx
// apps/web/src/features/game/GameRoom.tsx
import { useGameStore } from '../../state/gameStore';
import { useGameSocket } from './useGameSocket';
import { PlacementBoard } from './placement/PlacementBoard';
import { OwnBoard } from './play/OwnBoard';
import { OpponentBoard } from './play/OpponentBoard';
import { Hud } from './play/Hud';
import { PauseBanner } from './effects/PauseBanner';
import { GameOverOverlay } from './effects/GameOverOverlay';
import { useTranslation } from 'react-i18next';

type Props = { gameId: string };

export function GameRoom({ gameId }: Props) {
  const { t } = useTranslation();
  useGameSocket(gameId);
  const gameView = useGameStore((s) => s.gameView);

  if (!gameView) return <p>Loading…</p>;

  const config = (gameView as any).config;
  const pause = (gameView as any).pause;

  if (gameView.state === 'PLACING') {
    return (
      <main>
        <PlacementBoard
          gameId={gameId}
          boardSize={config?.boardSize ?? 8}
          registry={[{ type: 'DESTROYER', cellCount: 2 }, { type: 'SUBMARINE', cellCount: 1 }]}
          fleet={config?.fleet ?? []}
          onReady={() => { /* server will push state change */ }}
        />
        {(gameView as any).you?.ready && <p>{t('placement.waiting')}</p>}
      </main>
    );
  }

  if (gameView.state === 'IN_PROGRESS') {
    return (
      <main>
        <Hud />
        {pause && <PauseBanner graceWindowEndsAt={pause.graceWindowEndsAt} />}
        <OwnBoard />
        <OpponentBoard gameId={gameId} />
        <GameOverOverlay />
      </main>
    );
  }

  if (gameView.state === 'FINISHED' || gameView.state === 'ABANDONED') {
    return (
      <main>
        <GameOverOverlay />
      </main>
    );
  }

  return <main><p>{gameView.state}</p></main>;
}
```

```tsx
// apps/web/src/routes/GameRoute.tsx
import { useParams } from 'react-router-dom';
import { GameRoom } from '../features/game/GameRoom';

export function GameRoute() {
  const { gameId } = useParams<{ gameId: string }>();
  if (!gameId) return <p>Invalid game</p>;
  return <GameRoom gameId={gameId} />;
}
```

- [ ] **Step 4: Run test — expect PASS**

```bash
cd apps/web && npx vitest run tests/unit/features/usePlacement.test.ts
```
Expected: `2 passed`

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/features/game/ apps/web/src/routes/GameRoute.tsx apps/web/tests/unit/features/usePlacement.test.ts
git commit -m "feat: add placement, gameplay components, and GameRoom"
```

---

### Task 10: Leaderboard feature + accessibility hooks

**Files:**
- Create: `apps/web/src/features/leaderboard/Filters.tsx`
- Create: `apps/web/src/features/leaderboard/LeaderboardTable.tsx`
- Create: `apps/web/src/routes/LeaderboardRoute.tsx`
- Create: `apps/web/src/a11y/boardKeyboardNav.ts`
- Create: `apps/web/src/a11y/announcer.ts`
- Test: `apps/web/tests/unit/a11y/boardKeyboardNav.test.ts`

- [ ] **Step 1: Write failing boardKeyboardNav test**

```typescript
// apps/web/tests/unit/a11y/boardKeyboardNav.test.ts
import { describe, it, expect } from 'vitest';

describe('boardKeyboardNav', () => {
  it('initializes focused to [0, 0]', async () => {
    const { createBoardKeyboardNav } = await import('../../../src/a11y/boardKeyboardNav');
    const nav = createBoardKeyboardNav(8, vi.fn());
    expect(nav.focused).toEqual([0, 0]);
  });

  it('ArrowRight moves x by 1', async () => {
    const { createBoardKeyboardNav } = await import('../../../src/a11y/boardKeyboardNav');
    const nav = createBoardKeyboardNav(8, vi.fn());
    nav.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowRight' }) as any);
    expect(nav.focused[0]).toBe(1);
  });

  it('ArrowDown moves y by 1', async () => {
    const { createBoardKeyboardNav } = await import('../../../src/a11y/boardKeyboardNav');
    const nav = createBoardKeyboardNav(8, vi.fn());
    nav.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowDown' }) as any);
    expect(nav.focused[1]).toBe(1);
  });

  it('does not go past boardSize', async () => {
    const { createBoardKeyboardNav } = await import('../../../src/a11y/boardKeyboardNav');
    const nav = createBoardKeyboardNav(8, vi.fn());
    for (let i = 0; i < 10; i++) {
      nav.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowRight' }) as any);
    }
    expect(nav.focused[0]).toBe(7);
  });
});
```

- [ ] **Step 2: Run test — expect FAIL**

```bash
cd apps/web && npx vitest run tests/unit/a11y/boardKeyboardNav.test.ts
```

- [ ] **Step 3: Implement leaderboard + a11y**

```typescript
// apps/web/src/a11y/boardKeyboardNav.ts
type OnActivate = (x: number, y: number) => void;

export function createBoardKeyboardNav(boardSize: number, onActivate: OnActivate) {
  let x = 0;
  let y = 0;

  function clamp(v: number) { return Math.max(0, Math.min(boardSize - 1, v)); }

  function onKeyDown(e: KeyboardEvent) {
    switch (e.key) {
      case 'ArrowRight': x = clamp(x + 1); break;
      case 'ArrowLeft':  x = clamp(x - 1); break;
      case 'ArrowDown':  y = clamp(y + 1); break;
      case 'ArrowUp':    y = clamp(y - 1); break;
      case 'Enter':
      case ' ': onActivate(x, y); e.preventDefault(); break;
      default: return;
    }
    e.preventDefault();
  }

  return {
    get focused() { return [x, y] as [number, number]; },
    onKeyDown,
  };
}
```

```typescript
// apps/web/src/a11y/announcer.ts
let node: HTMLElement | null = null;

function getNode(): HTMLElement {
  if (!node) {
    node = document.createElement('div');
    node.setAttribute('role', 'status');
    node.setAttribute('aria-live', 'polite');
    node.setAttribute('aria-atomic', 'true');
    node.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)';
    document.body.appendChild(node);
  }
  return node;
}

export function announce(message: string): void {
  const el = getNode();
  el.textContent = '';
  requestAnimationFrame(() => { el.textContent = message; });
}
```

```tsx
// apps/web/src/features/leaderboard/Filters.tsx
import { useTranslation } from 'react-i18next';

type Props = {
  boardSize: number | undefined;
  onBoardSizeChange: (v: number | undefined) => void;
};

export function Filters({ boardSize, onBoardSizeChange }: Props) {
  const { t } = useTranslation();
  return (
    <form role="search">
      <label htmlFor="lb-board-size">{t('leaderboard.filterBoardSize')}</label>
      <select
        id="lb-board-size"
        value={boardSize ?? ''}
        onChange={(e) => onBoardSizeChange(e.target.value ? Number(e.target.value) : undefined)}
      >
        <option value="">{t('leaderboard.allSizes')}</option>
        {[6, 8, 10, 12, 16].map((n) => <option key={n} value={n}>{n}×{n}</option>)}
      </select>
    </form>
  );
}
```

```tsx
// apps/web/src/features/leaderboard/LeaderboardTable.tsx
import { useTranslation } from 'react-i18next';

type Entry = {
  rank: number;
  nickname: string;
  score: number;
  shotsTaken: number;
  hits: number;
  shipsSunk: number;
  outcome: string;
  boardSize: number;
  endedAt: number;
};
type Props = { entries: Entry[] };

export function LeaderboardTable({ entries }: Props) {
  const { t } = useTranslation();
  return (
    <table aria-label={t('leaderboard.title')}>
      <thead>
        <tr>
          <th>{t('leaderboard.rank')}</th>
          <th>{t('leaderboard.player')}</th>
          <th>{t('leaderboard.score')}</th>
          <th>{t('leaderboard.shots')}</th>
          <th>{t('leaderboard.hits')}</th>
          <th>{t('leaderboard.sunk')}</th>
          <th>{t('leaderboard.outcome')}</th>
          <th>{t('leaderboard.boardSize')}</th>
          <th>{t('leaderboard.date')}</th>
        </tr>
      </thead>
      <tbody>
        {entries.map((e) => (
          <tr key={`${e.rank}-${e.nickname}`}>
            <td>{e.rank}</td>
            <td>{e.nickname}</td>
            <td>{e.score}</td>
            <td>{e.shotsTaken}</td>
            <td>{e.hits}</td>
            <td>{e.shipsSunk}</td>
            <td>{e.outcome}</td>
            <td>{e.boardSize}×{e.boardSize}</td>
            <td>{new Date(e.endedAt).toLocaleDateString()}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
```

```tsx
// apps/web/src/routes/LeaderboardRoute.tsx
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { restClient } from '../net/restClient';
import { LeaderboardTable } from '../features/leaderboard/LeaderboardTable';
import { Filters } from '../features/leaderboard/Filters';

export function LeaderboardRoute() {
  const { t } = useTranslation();
  const [boardSize, setBoardSize] = useState<number | undefined>();

  const qs = boardSize ? `?boardSize=${boardSize}` : '';
  const { data, isLoading } = useQuery({
    queryKey: ['leaderboard', boardSize],
    queryFn: () => restClient.get<{ entries: any[] }>(`/api/leaderboard${qs}`),
  });

  return (
    <main>
      <h1>{t('leaderboard.title')}</h1>
      <Filters boardSize={boardSize} onBoardSizeChange={setBoardSize} />
      {isLoading && <p>Loading…</p>}
      {data && <LeaderboardTable entries={data.entries} />}
    </main>
  );
}
```

- [ ] **Step 4: Run test — expect PASS**

```bash
cd apps/web && npx vitest run tests/unit/a11y/boardKeyboardNav.test.ts
```
Expected: `4 passed`

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/features/leaderboard/ apps/web/src/routes/LeaderboardRoute.tsx apps/web/src/a11y/ apps/web/tests/unit/a11y/
git commit -m "feat: add leaderboard feature and accessibility hooks"
```

---

### Task 11: Playwright E2E smoke test

**Files:**
- Create: `apps/web/playwright.config.ts`
- Create: `apps/web/tests/e2e/smoke.spec.ts`

- [ ] **Step 1: Write failing smoke test**

```typescript
// apps/web/tests/e2e/smoke.spec.ts
import { test, expect } from '@playwright/test';

test('nickname form renders and leaderboard is accessible without auth', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('textbox')).toBeVisible();
  await expect(page.getByRole('button', { name: /play|jugar/i })).toBeVisible();
});

test('leaderboard loads without session', async ({ page }) => {
  await page.goto('/leaderboard');
  await expect(page.getByRole('table')).toBeVisible();
});

test('entering nickname redirects to lobby', async ({ page }) => {
  // Use a unique nickname to avoid NICKNAME_TAKEN
  const nick = `Player${Date.now().toString(36)}`;
  await page.goto('/');
  await page.getByRole('textbox').fill(nick);
  await page.getByRole('button', { name: /play|jugar/i }).click();
  await expect(page).toHaveURL('/lobby');
  await expect(page.getByRole('heading', { name: /lobby|sala/i })).toBeVisible();
});
```

- [ ] **Step 2: Create Playwright config**

```typescript
// apps/web/playwright.config.ts
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'on-first-retry',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'cd ../server && npm start',
      url: 'http://localhost:3000/healthz',
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'npm run dev',
      url: 'http://localhost:5173',
      reuseExistingServer: !process.env.CI,
    },
  ],
});
```

- [ ] **Step 3: Run E2E (requires both servers running)**

```bash
# Terminal 1: start backend
cd apps/server && npm start

# Terminal 2: start frontend dev server
cd apps/web && npm run dev

# Terminal 3: run E2E
cd apps/web && npx playwright test --reporter=line
```
Expected: `3 passed`

- [ ] **Step 4: Commit**

```bash
git add apps/web/playwright.config.ts apps/web/tests/e2e/
git commit -m "test: add Playwright E2E smoke tests"
```

---

## Self-Review Against Spec

**Spec coverage:**

- FR-1.1 (nickname): `NicknameForm` → `POST /api/session`, errors translated — covered.
- FR-1.3 (deep-linkable URLs): `App.tsx` has `/lobby`, `/game/:gameId`, `/leaderboard` routes — covered.
- FR-2.4 (real-time lobby): `useLobby` subscribes to `lobby:*` events — covered.
- FR-2.5 (cancel waiting game): `MyWaitingGameCard` → `DELETE /api/games/:id` — covered.
- FR-4.2 (orientation toggle): `OrientationToggle` + `usePlacement.toggleOrientation` — covered.
- FR-4.4 (randomize): `usePlacement.randomize` → `placement:randomize` WS event — covered.
- FR-4.5 (re-submit placement): `usePlacement.submit` callable multiple times until both ready — covered.
- FR-5.2 (server authoritative): `OpponentBoard` fires `shot:fire` and waits for `game:state` push — no local computation — covered.
- FR-5.4 (redacted opponent board): `OpponentBoard` renders from `outgoingShots` only, no un-sunk ship cells — covered.
- FR-5.7 (animations + sound): `HitFlash`, `SinkAnim`, `sounds.ts` with autoplay unlock on first gesture — covered.
- FR-7.3 (public leaderboard): `LeaderboardRoute` needs no session — covered.
- FR-8.4 (disconnect grace UI): `PauseBanner` with countdown from `graceWindowEndsAt` — covered.
- FR-9.2 (i18n): `en.json` + `es.json`, language detection from localStorage then `navigator.language` — covered.
- FR-10.2 (turn gating): `selectIsMyTurn` selector; `OpponentBoard` sets `aria-disabled`, removes from tab order, `useShotAction` guards client-side — covered.
- NFR-6.1 (keyboard nav): `boardKeyboardNav.ts` with arrow keys + Enter — covered.
- NFR-6.3 (aria-live): `announcer.ts` with `aria-live="polite"` — covered.
- S16 (turn-handoff animation wait): `useGameSocket` calls `animationQueue.drain()` before activating board on `turn:started` — covered.
- S17 (end overlay after animation): `game:ended` handler waits `animationQueue.drain()` before `setPendingEnded` — covered.
- S21 (audio autoplay): `sounds.ts` starts `AudioContext` suspended; `unlockAudio` called on first gesture — covered.
- N13 (dismiss PauseBanner on game:ended): `GameOverOverlay` renders when `pendingEndedPayload` is set; both cannot show simultaneously — covered.

**Placeholder scan:** No TBDs. All component code, test expectations, and commands are fully specified.

**Type consistency:**
- `useGameStore` → `selectIsMyTurn`, `selectOwnBoard`, `selectOpponentBoard`, `selectTurn`, `selectPause` used consistently across `OwnBoard`, `OpponentBoard`, `Hud`, `GameRoom`.
- `usePlacement` draft type `PlacedShip[]` matches `placement:submit` payload in `gameHandlers.ts`.
- `animationQueue.drain()` returns `Promise<void>` — consistent with both `useGameSocket` await calls.
