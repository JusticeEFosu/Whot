// WHOT Card Game Type Definitions

export type WhotShape = 'circle' | 'triangle' | 'cross' | 'square' | 'star' | 'whot';

export interface WhotCard {
    id: string;
    shape: WhotShape;
    value: number; // 1-14 for regular cards, 20 for Whot
}

export interface WhotPlayer {
    id: number;
    name: string;
    hand: WhotCard[];
    isAI: boolean;
    isHuman: boolean;
}

export type GamePhase = 'setup' | 'playing' | 'choosing-shape' | 'game-over';

// Animation events for the UI to visualize card movements
export type AnimationEventType = 'play-card' | 'draw-card' | 'reshuffle';
export interface AnimationEvent {
    type: AnimationEventType;
    card?: WhotCard;          // Optional for reshuffle
    fromPlayerIndex: number;   // who is the source (for play = source, for draw = -1 (deck), reshuffle = -2 (pile))
    toPlayerIndex?: number;    // who receives (for draw = target player, for play = -1 (pile), reshuffle = -1 (deck))
    delay?: number;            // stagger delay in ms for multi-card draws/reshuffle
}

export type PendingPickType = 'NONE' | 'PICK_TWO' | 'PICK_THREE';

export type AIDifficulty = 'easy' | 'medium' | 'hard' | 'extreme';

export interface HouseRules {
    defendPickTwo: boolean;       // Allow defending/counter-attacking Pick 2 with a 2 (1-for-1)
    allowCheckupWith1Or8: boolean; // Allow winning the game on a 1 (Hold On) or 8 (Suspension)
    allowCheckupWith20: boolean;  // Allow winning the game on a 20 (Whot)
    whotCount: number;            // Number of Whot (20) cards per deck (0 to 5)
    deckCount: 1 | 2;             // 1 deck (54 cards) or 2 decks (108 cards)
}

export const DEFAULT_HOUSE_RULES: HouseRules = {
    defendPickTwo: false,
    allowCheckupWith1Or8: true,
    allowCheckupWith20: true,
    whotCount: 5,
    deckCount: 1,
};

export interface AIScoreBreakdown {
    shedding: number;
    special: number;
    checkmate: number;
    insurance: number;
    shape: number;
    total: number;
}

export interface AICandidateLog {
    combo: string;
    score: number;
    breakdown: string;
    components?: AIScoreBreakdown;
}

export interface AIDecisionLogEntry {
    turn: number;
    playerName: string;
    action: 'play' | 'draw' | 'event';
    tableTopCard: string;
    calledShape: WhotShape | null;
    pendingPicks: number;
    hand: string[];
    opponents: { name: string; cardCount: number }[];
    candidates: AICandidateLog[];
    cardsLabel: string;
    reason: string;
    score?: number;
    drawnCards?: string[];
    voluntaryDraw?: boolean;
    selectionInfo?: {
        bestScore: number;
        windowCount: number;
        wasRandom: boolean;
        hitComboCap: boolean;
    };
}

export interface WhotGameState {
    deck: WhotCard[];
    discardPile: WhotCard[];
    players: WhotPlayer[];
    currentPlayerIndex: number;
    direction: 1 | -1; // 1 = clockwise, -1 = counter-clockwise
    pendingPicks: number; // Accumulated Pick 2 or Pick 3 count
    pendingPickType: PendingPickType; // Whether pending picks are from Pick 2 (undefendable) or Pick 3 (1-for-1 defendable)
    calledShape: WhotShape | null; // Shape called after playing Whot card
    phase: GamePhase;
    message: string;
    winner: WhotPlayer | null;
    lastAction: string;
    lastAnimationEvents: AnimationEvent[]; // Card movements for the UI to animate
    aiLogs: AIDecisionLogEntry[]; // AI & match decision history for post-match review
    seed: number; // RNG seed for reproducible matches
    houseRules: HouseRules; // Active house rules for this match
    aiDifficulty?: AIDifficulty; // AI difficulty level (defaults to 'medium')
    moveSeq?: number; // Monotonic move counter for online deduplication
    turnDeadline?: number; // Epoch ms when current online turn expires
    turnDurationMs?: number; // Duration in ms for current online turn (clock-skew safe)
    scores?: Record<number, number>; // Online session rematch scores keyed by seatIndex
}

export type WhotActionType =
    | 'PLAY_CARD'
    | 'DRAW_CARD'
    | 'CALL_SHAPE'
    | 'PASS'
    | 'ACCEPT_PICKS';

export interface WhotAction {
    type: WhotActionType;
    card?: WhotCard;
    shape?: WhotShape;
    playerId: number;
}

// Card display colors for each shape
// SHAPE_COLORS removed — card styling now uses images

// Shape symbols for display
export const SHAPE_SYMBOLS: Record<WhotShape, string> = {
    circle: '●',
    triangle: '▲',
    cross: '✚',
    square: '■',
    star: '★',
    whot: 'W',
};

