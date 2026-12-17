import { WhotCard, WhotGameState, WhotShape, HouseRules } from './whotTypes';

export interface RoomPlayerInfo {
    id: string;
    name: string;
    seatIndex: number;
}

export type ServerMessage =
    | { type: 'ROOM_STATE'; players: RoomPlayerInfo[]; hostId: string | null }
    | { type: 'PREPARE_MATCH'; players: RoomPlayerInfo[]; houseRules: HouseRules; mySeat: number }
    | { type: 'GAME_STATE'; state: WhotGameState; mySeat: number };

const DEFAULT_WS_BASE =
    typeof window !== 'undefined' && window.location.hostname === 'localhost'
        ? 'ws://localhost:8787'
        : typeof window !== 'undefined'
            ? `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`
            : 'wss://whot.justicefosu9.workers.dev';

export const getWsBaseUrl = (): string => {
    const envUrl = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_WHOT_WS_URL;
    return envUrl || DEFAULT_WS_BASE;
};

export class WhotMultiplayerClient {
    private ws: WebSocket | null = null;
    public readonly playerId: string;

    constructor(playerId?: string) {
        this.playerId = playerId || (typeof crypto !== 'undefined' && crypto.randomUUID
            ? crypto.randomUUID()
            : `p-${Math.random().toString(36).slice(2, 10)}`);
    }

    connect(
        roomCode: string,
        playerName: string,
        onMessage: (msg: ServerMessage) => void,
        onStatus?: (status: 'connecting' | 'connected' | 'closed' | 'error') => void
    ) {
        this.disconnect();
        onStatus?.('connecting');
        const url = `${getWsBaseUrl()}/room/${roomCode}`;
        const ws = new WebSocket(url);
        this.ws = ws;

        ws.onopen = () => {
            onStatus?.('connected');
            this.send({ type: 'JOIN', playerId: this.playerId, name: playerName });
        };

        ws.onmessage = (event) => {
            try {
                const msg = JSON.parse(String(event.data)) as ServerMessage;
                onMessage(msg);
            } catch {
                // Ignore malformed messages
            }
        };

        ws.onerror = () => onStatus?.('error');
        ws.onclose = () => onStatus?.('closed');
    }

    send(payload: Record<string, unknown>) {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify(payload));
        }
    }

    startGame(houseRules: HouseRules, startingCards: number) {
        this.send({ type: 'START', houseRules, startingCards });
    }

    playCombo(cards: WhotCard[], calledShape?: WhotShape) {
        this.send({ type: 'PLAY_COMBO', cards, calledShape });
    }

    draw() {
        this.send({ type: 'DRAW' });
    }

    playAgain() {
        this.send({ type: 'PLAY_AGAIN' });
    }

    ready() {
        this.send({ type: 'READY' });
    }

    disconnect() {
        if (this.ws) {
            this.ws.close();
            this.ws = null;
        }
    }
}
