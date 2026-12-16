import {
    WhotCard,
    WhotShape,
    WhotGameState,
    PendingPickType,
    AIDecisionLogEntry,
    AIScoreBreakdown,
    HouseRules,
    DEFAULT_HOUSE_RULES,
} from './whotTypes';
import {
    getNextPlayableInCombo,
    isComboReadyToPlay,
    canCheckupWithCard,
    doesCardKeepTurn,
    playCombo,
    playerDrawCards,
    getNextPlayerIndex,
    canPlayCard,
    chooseBestShape,
} from './whotEngine';


/**
 * Generate all legal, deduplicated single-card plays and multi-card combos from a hand
 */
const generateValidCombos = (
    hand: WhotCard[],
    topCard: WhotCard,
    calledShape: WhotShape | null,
    pendingPicks: number,
    pendingPickType: PendingPickType,
    playerCount: number,
    houseRules: HouseRules = DEFAULT_HOUSE_RULES,
    maxCombos: number = 250
): { combos: WhotCard[][]; hitCap: boolean } => {
    const combos: WhotCard[][] = [];
    const seenKeys = new Set<string>();
    let hitCap = false;

    const dfs = (currentCombo: WhotCard[], remaining: WhotCard[]) => {
        if (combos.length >= maxCombos) {
            hitCap = true;
            return;
        }

        if (currentCombo.length > 0 && isComboReadyToPlay(currentCombo, pendingPicks, pendingPickType)) {
            const last = currentCombo[currentCombo.length - 1];
            const isWinningDrop = remaining.length === 0;
            if (!isWinningDrop || canCheckupWithCard(last, houseRules)) {
                const prefixIds = currentCombo.slice(0, -1).map(c => c.id).sort().join(',');
                const key = `${prefixIds}|${last.id}`;
                if (!seenKeys.has(key)) {
                    seenKeys.add(key);
                    combos.push(currentCombo);
                }
            }
        }

        const nextOptions = getNextPlayableInCombo(
            remaining,
            currentCombo,
            topCard,
            calledShape,
            pendingPicks,
            pendingPickType,
            playerCount,
            houseRules
        );

        for (const nextCard of nextOptions) {
            if (combos.length >= maxCombos) {
                hitCap = true;
                break;
            }
            dfs(
                [...currentCombo, nextCard],
                remaining.filter(c => c.id !== nextCard.id)
            );
        }
    };

    dfs([], hand);
    return { combos, hitCap };
};

/**
 * Quick check: can `remainingHand` be emptied in a single combo next turn from `newTopCard`?
 */
const hasOneDropWin = (
    remainingHand: WhotCard[],
    newTopCard: WhotCard,
    newCalledShape: WhotShape | null,
    playerCount: number,
    houseRules: HouseRules = DEFAULT_HOUSE_RULES
): boolean => {
    if (remainingHand.length === 0) return false;
    let found = false;
    let steps = 0;

    const dfs = (currentCombo: WhotCard[], remaining: WhotCard[]) => {
        if (found || steps > 120) return;
        steps++;

        if (remaining.length === 0) {
            const last = currentCombo[currentCombo.length - 1];
            if (last && canCheckupWithCard(last, houseRules)) {
                found = true;
            }
            return;
        }

        const nextOptions = getNextPlayableInCombo(
            remaining,
            currentCombo,
            newTopCard,
            newCalledShape,
            0,
            'NONE',
            playerCount,
            houseRules
        );

        for (const nextCard of nextOptions) {
            if (found) break;
            dfs(
                [...currentCombo, nextCard],
                remaining.filter(c => c.id !== nextCard.id)
            );
        }
    };

    dfs([], remainingHand);
    return found;
};

/**
 * Score a candidate combo with full component breakdown
 */
const scoreComboDetailed = (
    combo: WhotCard[],
    hand: WhotCard[],
    state: WhotGameState,
    playerIndex: number,
    hasNonWhotPlay: boolean
): { total: number; breakdown: AIScoreBreakdown; isPriorityBlockOrDefense: boolean; reason: string } => {
    const remainingHand = hand.filter(c => !combo.some(played => played.id === c.id));

    // 1. Instant win — always take it immediately
    if (remainingHand.length === 0) {
        return {
            total: 100000,
            breakdown: { shedding: 100000, special: 0, checkmate: 0, insurance: 0, shape: 0, total: 100000 },
            isPriorityBlockOrDefense: true,
            reason: 'Instant win!',
        };
    }

    const playerCount = state.players.length;
    const lastCard = combo[combo.length - 1];
    const nextIdx = getNextPlayerIndex({ ...state, currentPlayerIndex: playerIndex });
    const nextPlayer = state.players[nextIdx];
    const nextLen = nextPlayer.hand.length;
    const opponents = state.players.filter((_, i) => i !== playerIndex);
    const anyOpponent1 = opponents.some(p => p.hand.length === 1);
    const anyOpponent2 = opponents.some(p => p.hand.length === 2);

    let shedding = combo.length * 12;
    let special = 0;
    let checkmate = 0;
    let insurance = 0;
    let shape = 0;
    let isPriorityBlockOrDefense = false;

    // 2. Special cards & tapered threat bonuses
    const gmCount = combo.filter(c => c.value === 14).length;
    const twoCount = combo.filter(c => c.value === 2).length;
    const fiveCount = combo.filter(c => c.value === 5).length;

    if (gmCount > 0) {
        special += gmCount * (playerCount * 5);
        if (anyOpponent1) {
            special += 32;
            isPriorityBlockOrDefense = true;
        } else if (anyOpponent2) {
            special += 16;
        }
    }

    if (twoCount > 0) {
        const twoPerCard = nextLen <= 2 ? 42 : nextLen === 3 ? 22 : nextLen === 4 ? 12 : 4;
        special += twoCount * twoPerCard;
        if (nextLen <= 2) isPriorityBlockOrDefense = true;
    }

    if (fiveCount > 0) {
        if (state.pendingPicks > 0 && state.pendingPickType === 'PICK_THREE') {
            special += 35 + (fiveCount - Math.ceil(state.pendingPicks / 3)) * 18;
            isPriorityBlockOrDefense = true;
        } else {
            const fivePerCard = nextLen <= 2 ? 38 : nextLen === 3 ? 20 : nextLen === 4 ? 10 : 4;
            special += fiveCount * fivePerCard;
            if (nextLen <= 2) isPriorityBlockOrDefense = true;
        }
    }

    if (lastCard.value === 8) {
        if (nextLen <= 2) {
            special += 38;
            isPriorityBlockOrDefense = true;
        } else {
            special += 10;
        }
    }

    // Dead turn-keeper check for 1 or 14 ending the combo
    if (lastCard.value === 1 || lastCard.value === 14) {
        const hasNonWhotFollowUp = remainingHand.some(c => canPlayCard(c, lastCard, null) && c.shape !== 'whot');
        if (hasNonWhotFollowUp) {
            special += 6;
        } else {
            special -= 12;
        }
    }

    // 3. 2-Turn Checkmate Setup check on leftover hand
    const projectedShape = lastCard.shape === 'whot' ? chooseBestShape(remainingHand) : null;
    if (remainingHand.length <= 6 && hasOneDropWin(remainingHand, lastCard, projectedShape, playerCount, state.houseRules)) {
        const isGuaranteedWhotFinish = remainingHand.length === 1 && remainingHand[0].shape === 'whot';
        checkmate += isGuaranteedWhotFinish ? 150 : 120;
    }

    // 4. Insurance & Whot scoring
    if (hand.length > 4) {
        if (remainingHand.some(c => c.value === 5)) insurance += 7;
        if (remainingHand.some(c => c.value === 20)) insurance += 5;
        if (lastCard.value === 20) insurance -= 14;
    } else if (lastCard.value === 20 && !hasNonWhotPlay) {
        insurance += 15;
    }

    // 5. Shape synergy (including Whot's chosen shape!)
    const effectiveShape = lastCard.shape === 'whot' ? projectedShape : lastCard.shape;
    if (effectiveShape) {
        const sameShapeRemaining = remainingHand.filter(c => c.shape === effectiveShape).length;
        shape += sameShapeRemaining * 2;
    }

    const total = shedding + special + checkmate + insurance + shape;
    const breakdown: AIScoreBreakdown = { shedding, special, checkmate, insurance, shape, total };

    // Component-driven reason label
    let reason = 'Best shedding / shape play';
    if (checkmate >= 120) {
        reason = '2-turn checkmate setup';
    } else if (state.pendingPicks > 0 && state.pendingPickType === 'PICK_THREE') {
        reason = fiveCount > Math.ceil(state.pendingPicks / 3)
            ? 'Defended & counter-stacked Pick 3'
            : 'Defended Pick 3';
    } else if (special >= shedding && special >= shape && special > 0) {
        if (anyOpponent1 && gmCount > 0) reason = 'Forced 1-card opponent to draw';
        else if (nextLen <= 2 && [2, 5, 8].includes(lastCard.value)) reason = `Blocked ${nextPlayer.name} (${nextLen} left)`;
        else if (gmCount > 0) reason = 'General Market pressure';
        else reason = 'Action card tempo';
    } else if (combo.length >= 2) {
        reason = `${combo.length}-card combo`;
    } else if (shape > shedding) {
        reason = 'Shape synergy';
    }

    return { total, breakdown, isPriorityBlockOrDefense, reason };
};

/**
 * AI chooses best move (single card, combo, or intentional draw)
 */
export const getAIMove = (
    state: WhotGameState,
    playerIndex: number
): {
    action: 'play' | 'draw';
    cards?: WhotCard[];
    shape?: WhotShape;
    reason: string;
    score?: number;
    candidates?: { combo: string; score: number; breakdown: string; components?: AIScoreBreakdown }[];
    selectionInfo?: { bestScore: number; windowCount: number; wasRandom: boolean; hitComboCap: boolean };
} => {
    const player = state.players[playerIndex];
    const topCard = state.discardPile[state.discardPile.length - 1];

    const { combos: validCombos, hitCap } = generateValidCombos(
        player.hand,
        topCard,
        state.calledShape,
        state.pendingPicks,
        state.pendingPickType,
        state.players.length,
        state.houseRules
    );

    if (validCombos.length === 0) {
        const reason = state.pendingPicks > 0
            ? `No defense for Pick ${state.pendingPicks}`
            : 'No playable cards';
        return { action: 'draw', reason };
    }

    const hasNonWhotPlay = validCombos.some(c => c[0].shape !== 'whot');
    const anyOpponentLow = state.players.some((p, i) => i !== playerIndex && p.hand.length <= 2);

    // Intentional draw when every legal play is a Whot, hand > 4, and no opponent is <= 2 cards
    if (!hasNonWhotPlay && player.hand.length > 4 && !anyOpponentLow && state.pendingPicks === 0) {
        return {
            action: 'draw',
            reason: 'Saved Whot (20) — drew intentionally',
            candidates: [{
                combo: 'DRAW',
                score: 0,
                breakdown: 'Saved Whot (20) — drew intentionally',
            }],
        };
    }

    const scored = validCombos.map(combo => {
        const res = scoreComboDetailed(combo, player.hand, state, playerIndex, hasNonWhotPlay);
        return { combo, ...res };
    });

    scored.sort((a, b) => b.total - a.total);
    const best = scored[0];
    const bestScore = best.total;
    const bestUsesWhot = best.combo.some(c => c.shape === 'whot');
    const windowSize = anyOpponentLow ? 3 : 8;

    let chosen = best;
    let windowCount = 1;
    let wasRandom = false;

    if (bestScore < 90000) {
        const topCandidates = scored.filter(s => {
            if (bestScore - s.total > windowSize) return false;
            // Never randomize between a priority block/defense and a plain play
            if (best.isPriorityBlockOrDefense && !s.isPriorityBlockOrDefense) return false;
            // Never let a Whot-spending combo win the random window unless the top move itself uses a Whot
            if (!bestUsesWhot && s.combo.some(c => c.shape === 'whot')) return false;
            return true;
        });
        windowCount = topCandidates.length;
        if (windowCount > 1) {
            chosen = topCandidates[Math.floor(Math.random() * windowCount)];
            wasRandom = true;
        }
    }

    const lastCard = chosen.combo[chosen.combo.length - 1];
    let shape: WhotShape | undefined;
    if (lastCard.shape === 'whot') {
        const remaining = player.hand.filter(c => !chosen.combo.some(played => played.id === c.id));
        shape = chooseBestShape(remaining);
    }

    const candidates = scored.slice(0, 8).map(s => ({
        combo: s.combo.map(c => `${c.shape} ${c.value}`).join(' -> '),
        score: Math.round(s.total),
        breakdown: s.reason,
        components: s.breakdown,
    }));

    return {
        action: 'play',
        cards: chosen.combo,
        shape,
        reason: chosen.reason,
        score: Math.round(chosen.total),
        candidates,
        selectionInfo: {
            bestScore: Math.round(bestScore),
            windowCount,
            wasRandom,
            hitComboCap: hitCap,
        },
    };
};

/**
 * Execute AI turn
 */
export const executeAITurn = (state: WhotGameState): WhotGameState => {
    const currentPlayer = state.players[state.currentPlayerIndex];

    if (!currentPlayer.isAI) {
        return state;
    }

    const move = getAIMove(state, state.currentPlayerIndex);
    const topCard = state.discardPile[state.discardPile.length - 1];
    let nextState = state;
    let cardsLabel = '';
    let drawnCards: string[] | undefined;

    if (move.action === 'draw') {
        const drawCount = state.pendingPicks > 0 ? state.pendingPicks : 1;
        cardsLabel = `Drew ${drawCount} ${drawCount === 1 ? 'card' : 'cards'}`;
        nextState = playerDrawCards(state, state.currentPlayerIndex, drawCount);
        const newHand = nextState.players[state.currentPlayerIndex].hand;
        drawnCards = newHand.slice(currentPlayer.hand.length).map(c => `${c.shape} ${c.value}`);
    } else if (move.cards && move.cards.length > 0) {
        cardsLabel = move.cards.map(c => `${c.shape} ${c.value}`).join(' -> ');
        if (move.shape) cardsLabel += ` (called ${move.shape})`;
        nextState = playCombo(state, state.currentPlayerIndex, move.cards, move.shape);
    }

    const logEntry: AIDecisionLogEntry = {
        turn: nextState.aiLogs.length,
        playerName: currentPlayer.name,
        action: move.action,
        tableTopCard: `${topCard.shape} ${topCard.value}`,
        calledShape: state.calledShape,
        pendingPicks: state.pendingPicks,
        hand: currentPlayer.hand.map(c => `${c.shape} ${c.value}`),
        opponents: state.players
            .filter((_, i) => i !== state.currentPlayerIndex)
            .map(p => ({ name: p.name, cardCount: p.hand.length })),
        candidates: move.candidates || [],
        cardsLabel,
        reason: move.reason,
        score: move.score,
        drawnCards,
        selectionInfo: move.selectionInfo,
    };

    return {
        ...nextState,
        aiLogs: [...nextState.aiLogs, logEntry],
    };
};
