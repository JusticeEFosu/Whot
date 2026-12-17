import {
    WhotCard,
    WhotGameState,
    WhotShape,
    HouseRules,
    DEFAULT_HOUSE_RULES,
} from '../src/services/whotTypes';
import {
    initializeGame,
    playCombo,
    playerDrawCards,
} from '../src/services/whotEngine';
import { executeAITurn } from '../src/services/whotAI';

interface Env {
    WHOT_ROOM: DurableObjectNamespace;
    ASSETS: { fetch: (req: Request) => Promise<Response> };
}

interface RoomPlayer {
    id: string;
    name: string;
    seatIndex: number;
}

type ClientMessage =
    | { type: 'JOIN'; playerId: string; name: string }
    | { type: 'START'; houseRules: HouseRules; startingCards: number }
    | { type: 'READY' }
    | { type: 'TAKE_OVER' }
    | { type: 'PLAY_COMBO'; cards: WhotCard[]; calledShape?: WhotShape }
    | { type: 'DRAW' }
    | { type: 'PLAY_AGAIN' };

export class WhotRoom {
    private state: DurableObjectState;
    private sessions: Map<WebSocket, { playerId: string }> = new Map();
    private players: RoomPlayer[] = [];
    private gameState: WhotGameState | null = null;
    private houseRules: HouseRules = DEFAULT_HOUSE_RULES;
    private startingCards: number = 5;
    private moveSeq: number = 0;
    private readyPlayers: Set<string> = new Set();
    private prepareTimer: ReturnType<typeof setTimeout> | null = null;
    private isPreparing: boolean = false;
    private turnTimer: ReturnType<typeof setTimeout> | null = null;
    private turnDeadline: number | null = null;
    private turnDurationMs: number | null = null;
    private timeouts: Map<number, number> = new Map();
    private aiTakeover: Set<number> = new Set();
    private scores: Record<number, number> = {};

    constructor(state: DurableObjectState) {
        this.state = state;
    }

    async fetch(request: Request): Promise<Response> {
        if (request.headers.get('Upgrade') !== 'websocket') {
            return new Response('Expected WebSocket', { status: 426 });
        }

        const pair = new WebSocketPair();
        const [client, server] = Object.values(pair);
        server.accept();

        const tempId = crypto.randomUUID();
        this.sessions.set(server, { playerId: tempId });

        server.addEventListener('message', (event) => {
            try {
                const msg = JSON.parse(String(event.data)) as ClientMessage;
                this.handleMessage(server, msg);
            } catch {
                // Ignore malformed messages
            }
        });

        server.addEventListener('close', () => {
            const session = this.sessions.get(server);
            this.sessions.delete(server);
            if (this.sessions.size === 0) {
                // Everyone left: reset room so the 4-digit code is immediately fresh
                this.clearTurnTimer();
                if (this.prepareTimer) {
                    clearTimeout(this.prepareTimer);
                    this.prepareTimer = null;
                }
                this.isPreparing = false;
                this.players = [];
                this.gameState = null;
                this.scores = {};
                return;
            }
            if (session && !this.gameState) {
                this.players = this.players
                    .filter(p => p.id !== session.playerId)
                    .map((p, idx) => ({ ...p, seatIndex: idx }));
                this.broadcastRoomState();
            }
        });

        return new Response(null, { status: 101, webSocket: client });
    }

    private handleMessage(ws: WebSocket, msg: ClientMessage) {
        const session = this.sessions.get(ws);
        if (!session) return;

        if (msg.type === 'JOIN') {
            session.playerId = msg.playerId;
            const existing = this.players.find(p => p.id === msg.playerId);
            if (!existing && this.players.length < 4 && !this.gameState) {
                this.players.push({
                    id: msg.playerId,
                    name: msg.name.trim() || `Player ${this.players.length + 1}`,
                    seatIndex: this.players.length,
                });
            } else if (existing && this.isPreparing) {
                try {
                    ws.send(JSON.stringify({
                        type: 'PREPARE_MATCH',
                        players: this.players,
                        houseRules: this.houseRules,
                        mySeat: existing.seatIndex,
                    }));
                } catch { /* ignore */ }
            } else if (existing && this.gameState) {
                // Reconnecting player: hand control back from AI if taken over
                if (this.aiTakeover.has(existing.seatIndex)) {
                    this.aiTakeover.delete(existing.seatIndex);
                    this.timeouts.set(existing.seatIndex, 0);
                    this.gameState.players[existing.seatIndex].isAI = false;
                    this.gameState.lastAction = `${existing.name} reconnected`;
                    this.moveSeq++;
                    this.broadcastGameState();
                } else {
                    this.sendGameStateTo(ws, session.playerId);
                }
            }
            this.broadcastRoomState();
            return;
        }

        if (msg.type === 'START') {
            if (this.isPreparing || this.players.length < 2) return;
            if (this.players[0]?.id !== session.playerId) return; // Host only
            this.houseRules = msg.houseRules;
            this.startingCards = msg.startingCards;
            this.prepareMatch();
            return;
        }

        if (msg.type === 'PLAY_AGAIN') {
            if (this.isPreparing || !this.gameState || this.players[0]?.id !== session.playerId) return;
            this.prepareMatch();
            return;
        }

        if (msg.type === 'READY') {
            this.readyPlayers.add(session.playerId);
            if (this.readyPlayers.size >= this.players.length && this.prepareTimer) {
                clearTimeout(this.prepareTimer);
                this.prepareTimer = null;
                this.startNewMatch();
            }
            return;
        }

        if (!this.gameState || this.gameState.phase === 'game-over') return;
        const player = this.players.find(p => p.id === session.playerId);
        if (!player) return;

        if (msg.type === 'TAKE_OVER') {
            if (this.aiTakeover.has(player.seatIndex)) {
                this.aiTakeover.delete(player.seatIndex);
                this.timeouts.set(player.seatIndex, 0);
                this.gameState.players[player.seatIndex].isAI = false;
                this.gameState.lastAction = `${player.name} took back control`;
                this.moveSeq++;
                this.resetTurnTimer();
                this.broadcastGameState();
            }
            return;
        }

        if (this.gameState.currentPlayerIndex !== player.seatIndex) return;

        if (msg.type === 'PLAY_COMBO') {
            this.timeouts.set(player.seatIndex, 0);
            this.aiTakeover.delete(player.seatIndex);
            this.gameState = playCombo(this.gameState, player.seatIndex, msg.cards, msg.calledShape);
            if (this.gameState.phase === 'game-over' && this.gameState.winner) {
                const winId = this.gameState.winner.id;
                this.scores[winId] = (this.scores[winId] ?? 0) + 1;
            }
            this.moveSeq++;
            this.resetTurnTimer();
            this.broadcastGameState();
        } else if (msg.type === 'DRAW') {
            this.timeouts.set(player.seatIndex, 0);
            this.aiTakeover.delete(player.seatIndex);
            const count = this.gameState.pendingPicks > 0 ? this.gameState.pendingPicks : 1;
            this.gameState = playerDrawCards(this.gameState, player.seatIndex, count);
            this.moveSeq++;
            this.resetTurnTimer();
            this.broadcastGameState();
        }
    }

    private prepareMatch() {
        this.isPreparing = true;
        this.readyPlayers.clear();
        if (this.prepareTimer) {
            clearTimeout(this.prepareTimer);
        }
        for (const [ws, session] of this.sessions.entries()) {
            const mySeat = this.players.find(p => p.id === session.playerId)?.seatIndex ?? 0;
            try {
                ws.send(JSON.stringify({
                    type: 'PREPARE_MATCH',
                    players: this.players,
                    houseRules: this.houseRules,
                    mySeat,
                }));
            } catch { /* ignore */ }
        }
        this.prepareTimer = setTimeout(() => {
            this.prepareTimer = null;
            this.startNewMatch();
        }, 4000);
    }

    private startNewMatch() {
        this.isPreparing = false;
        const names = this.players.map(p => p.name);
        const raw = initializeGame(
            this.players.length,
            names[0],
            undefined,
            undefined,
            this.houseRules,
            names.slice(1),
            this.startingCards
        );
        // All players are human in online mode
        raw.players = raw.players.map((p, idx) => ({
            ...p,
            name: names[idx] ?? p.name,
            isAI: false,
            isHuman: true,
        }));
        this.gameState = raw;
        this.timeouts.clear();
        this.aiTakeover.clear();
        this.moveSeq++;
        this.resetTurnTimer();
        this.broadcastGameState();
    }

    private clearTurnTimer() {
        if (this.turnTimer) {
            clearTimeout(this.turnTimer);
            this.turnTimer = null;
        }
        this.turnDeadline = null;
    }

    private resetTurnTimer() {
        this.clearTurnTimer();
        if (!this.gameState || this.gameState.phase !== 'playing') return;

        const currentSeat = this.gameState.currentPlayerIndex;
        if (this.aiTakeover.has(currentSeat)) {
            this.turnDurationMs = 1_500;
            this.turnDeadline = Date.now() + 1_500;
            this.turnTimer = setTimeout(() => {
                if (!this.gameState || this.gameState.phase !== 'playing') return;
                this.gameState = executeAITurn(this.gameState);
                this.moveSeq++;
                this.resetTurnTimer();
                this.broadcastGameState();
            }, 1_200);
            return;
        }

        const durationMs = (this.timeouts.get(currentSeat) ?? 0) >= 1 ? 15_000 : 60_000;
        this.turnDurationMs = durationMs;
        this.turnDeadline = Date.now() + durationMs;
        this.turnTimer = setTimeout(() => {
            if (!this.gameState || this.gameState.phase !== 'playing') return;
            const seat = this.gameState.currentPlayerIndex;
            const nextTimeouts = (this.timeouts.get(seat) ?? 0) + 1;
            this.timeouts.set(seat, nextTimeouts);

            if (nextTimeouts >= 2) {
                this.aiTakeover.add(seat);
                this.gameState.players[seat].isAI = true;
                const pName = this.gameState.players[seat].name;
                this.gameState = executeAITurn(this.gameState);
                this.gameState.lastAction = `${pName} timed out — AI took over`;
            } else {
                const count = this.gameState.pendingPicks > 0 ? this.gameState.pendingPicks : 1;
                this.gameState = playerDrawCards(this.gameState, seat, count);
            }
            this.moveSeq++;
            this.resetTurnTimer();
            this.broadcastGameState();
        }, durationMs);
    }

    private broadcastRoomState() {
        const payload = JSON.stringify({
            type: 'ROOM_STATE',
            players: this.players,
            hostId: this.players[0]?.id ?? null,
        });
        for (const ws of this.sessions.keys()) {
            try { ws.send(payload); } catch { /* ignore */ }
        }
    }

    private sanitizeStateFor(playerId: string): WhotGameState | null {
        if (!this.gameState) return null;
        const mySeat = this.players.find(p => p.id === playerId)?.seatIndex ?? -1;
        return {
            ...this.gameState,
            moveSeq: this.moveSeq,
            turnDeadline: this.turnDeadline ?? undefined,
            turnDurationMs: this.turnDurationMs ?? undefined,
            scores: this.scores,
            players: this.gameState.players.map((p, idx) => ({
                ...p,
                isHuman: idx === mySeat,
                hand: idx === mySeat
                    ? p.hand
                    : p.hand.map((_, cIdx) => ({ id: `hidden-${idx}-${cIdx}`, shape: 'whot', value: 0 })),
            })),
        };
    }

    private sendGameStateTo(ws: WebSocket, playerId: string) {
        const sanitized = this.sanitizeStateFor(playerId);
        if (!sanitized) return;
        const mySeat = this.players.find(p => p.id === playerId)?.seatIndex ?? 0;
        try {
            ws.send(JSON.stringify({ type: 'GAME_STATE', state: sanitized, mySeat }));
        } catch { /* ignore */ }
    }

    private broadcastGameState() {
        for (const [ws, session] of this.sessions.entries()) {
            this.sendGameStateTo(ws, session.playerId);
        }
    }
}

export default {
    async fetch(request: Request, env: Env): Promise<Response> {
        const url = new URL(request.url);
        const match = url.pathname.match(/^\/room\/(\d{4})$/);
        if (match) {
            const roomCode = match[1];
            const id = env.WHOT_ROOM.idFromName(roomCode);
            const stub = env.WHOT_ROOM.get(id);
            return stub.fetch(request);
        }
        return env.ASSETS.fetch(request);
    },
};
