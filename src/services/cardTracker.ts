import {
    WhotCard,
    WhotShape,
    WhotGameState,
    HouseRules,
    DEFAULT_HOUSE_RULES,
} from './whotTypes';
import { createDeck } from './whotEngine';

const REGULAR_SHAPES: WhotShape[] = ['circle', 'triangle', 'cross', 'square', 'star'];

/**
 * Public-information-only card tracker for Extreme AI.
 * Never reads any opponent's hand.
 */
export class CardTracker {
    private fullDeck: WhotCard[];
    private seenIds: Set<string> = new Set();
    private estimatedHandSizes: Map<number, number> = new Map();
    private lacksShape: Map<number, Set<WhotShape>> = new Map();
    private houseRules: HouseRules;

    constructor(
        playerCount: number,
        startingCardsPerPlayer: number,
        startCard: WhotCard,
        houseRules: HouseRules = DEFAULT_HOUSE_RULES
    ) {
        this.houseRules = houseRules;
        this.fullDeck = createDeck(houseRules);
        this.seenIds.add(startCard.id);

        for (let i = 0; i < playerCount; i++) {
            this.estimatedHandSizes.set(i, startingCardsPerPlayer);
            this.lacksShape.set(i, new Set());
        }
    }

    /** Record a card played publicly onto the discard pile */
    onCardPlayed(playerIndex: number, card: WhotCard): void {
        this.seenIds.add(card.id);
        const cur = this.estimatedHandSizes.get(playerIndex) ?? 0;
        this.estimatedHandSizes.set(playerIndex, Math.max(0, cur - 1));
        if (card.shape !== 'whot') {
            this.lacksShape.get(playerIndex)?.delete(card.shape);
        }
    }

    /** Record a public draw event */
    onCardsDrawn(
        playerIndex: number,
        count: number,
        activeShape: WhotShape | null,
        isForcedDraw: boolean
    ): void {
        const cur = this.estimatedHandSizes.get(playerIndex) ?? 0;
        this.estimatedHandSizes.set(playerIndex, cur + count);

        // If they drew voluntarily (not forced by Pick 2/3/14) while a shape was active, they likely lack it
        if (!isForcedDraw && activeShape && activeShape !== 'whot') {
            this.lacksShape.get(playerIndex)?.add(activeShape);
        }
        // Picking up cards could give them any shape, so clear lacks-shape flags on forced/voluntary pickup of multiple cards
        if (count > 1) {
            this.lacksShape.get(playerIndex)?.clear();
        }
    }

    /** On market reshuffle, only the top discard card + own hand remain known */
    onReshuffle(topDiscardCard: WhotCard, ownHand: WhotCard[]): void {
        this.seenIds.clear();
        this.seenIds.add(topDiscardCard.id);
        for (const c of ownHand) {
            this.seenIds.add(c.id);
        }
    }

    /** Build a tracker from public state (AI logs / discard pile) without peeking at opponent hands */
    static fromPublicState(state: WhotGameState, aiPlayerIndex: number): CardTracker {
        const startCard = state.discardPile[0];
        const tracker = new CardTracker(
            state.players.length,
            5,
            startCard,
            state.houseRules
        );
        // Mark all cards in discard pile and own hand as seen
        for (const c of state.discardPile) {
            tracker.seenIds.add(c.id);
        }
        const ownHand = state.players[aiPlayerIndex]?.hand ?? [];
        for (const c of ownHand) {
            tracker.seenIds.add(c.id);
        }
        // Sync estimated hand sizes from public card counts
        state.players.forEach((p, idx) => {
            tracker.estimatedHandSizes.set(idx, p.hand.length);
        });
        // Replay public AI/table logs for lacks-shape inference
        for (const entry of state.aiLogs) {
            const pIdx = state.players.findIndex(p => p.name === entry.playerName);
            if (pIdx === -1 || pIdx === aiPlayerIndex) continue;
            if (entry.action === 'draw') {
                const shape = entry.calledShape ?? (entry.tableTopCard.split(' ')[0] as WhotShape);
                tracker.onCardsDrawn(pIdx, 1, shape, entry.pendingPicks > 0);
            } else if (entry.action === 'play') {
                const shape = entry.tableTopCard.split(' ')[0] as WhotShape;
                if (shape && shape !== 'whot') {
                    tracker.lacksShape.get(pIdx)?.delete(shape);
                }
            }
        }
        return tracker;
    }

    getUnseenPool(ownHand: WhotCard[]): WhotCard[] {
        const ownIds = new Set(ownHand.map(c => c.id));
        return this.fullDeck.filter(c => !this.seenIds.has(c.id) && !ownIds.has(c.id));
    }

    getEstimatedHandSize(playerIndex: number): number {
        return this.estimatedHandSizes.get(playerIndex) ?? 0;
    }

    doesPlayerLackShape(playerIndex: number, shape: WhotShape): boolean {
        return this.lacksShape.get(playerIndex)?.has(shape) ?? false;
    }

    /** Pick a shape that opponents likely lack, falling back to most-held */
    chooseTrackedShape(ownRemainingHand: WhotCard[], aiPlayerIndex: number, fallbackShape: WhotShape): WhotShape {
        let bestShape: WhotShape | null = null;
        let bestLackCount = 0;

        for (const shape of REGULAR_SHAPES) {
            let lackCount = 0;
            for (const [idx, lacking] of this.lacksShape.entries()) {
                if (idx !== aiPlayerIndex && lacking.has(shape)) lackCount++;
            }
            if (lackCount > bestLackCount) {
                bestLackCount = lackCount;
                bestShape = shape;
            }
        }

        return bestShape ?? fallbackShape;
    }

    /** Probability (0..1) that an unseen card has value `val` */
    getUnseenValueRatio(ownHand: WhotCard[], value: number): number {
        const unseen = this.getUnseenPool(ownHand);
        if (unseen.length === 0) return 0;
        const matches = unseen.filter(c => c.value === value).length;
        return matches / unseen.length;
    }
}
