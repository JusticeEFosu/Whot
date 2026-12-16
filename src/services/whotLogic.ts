// WHOT Card Game Logic & AI

import {
    WhotCard,
    WhotShape,
    WhotPlayer,
    WhotGameState,
    PendingPickType,
    AIDecisionLogEntry,
    AIScoreBreakdown,
    GamePhase,
    AnimationEvent,
    HouseRules,
    DEFAULT_HOUSE_RULES,
} from './whotTypes';

/**
 * Seeded PRNG (Mulberry32) for reproducible shuffles and AI tie-breaks
 */
export const createRng = (seed: number): (() => number) => {
    let a = seed >>> 0;
    return () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
};

// ==================== DECK MANAGEMENT ====================

// Nigerian Whot Deck Composition (54 cards)
const DECK_COMPOSITION: Record<WhotShape, number[]> = {
    circle: [1, 2, 3, 4, 5, 7, 8, 10, 11, 12, 13, 14],
    triangle: [1, 2, 3, 4, 5, 7, 8, 10, 11, 12, 13, 14],
    cross: [1, 2, 3, 5, 7, 10, 11, 13, 14],
    square: [1, 2, 3, 5, 7, 10, 11, 13, 14],
    star: [1, 2, 3, 4, 5, 7, 8],
    whot: [20, 20, 20, 20, 20]
};

/**
 * Create a Nigerian WHOT deck respecting house rules (1 or 2 decks, 0-5 Whot cards per deck)
 */
export const createDeck = (houseRules: HouseRules = DEFAULT_HOUSE_RULES): WhotCard[] => {
    const deck: WhotCard[] = [];
    let id = 0;
    const deckCopies = houseRules.deckCount === 2 ? 2 : 1;
    const whotLimit = Math.max(0, Math.min(5, houseRules.whotCount));

    for (let copy = 0; copy < deckCopies; copy++) {
        for (const [shape, values] of Object.entries(DECK_COMPOSITION)) {
            const effectiveValues = shape === 'whot' ? values.slice(0, whotLimit) : values;
            for (const value of effectiveValues) {
                deck.push({
                    id: `card-${id++}`,
                    shape: shape as WhotShape,
                    value,
                });
            }
        }
    }

    return deck;
};

/**
 * Check if a card is allowed to be the final winning card under house rules
 */
export const canCheckupWithCard = (card: WhotCard, houseRules: HouseRules = DEFAULT_HOUSE_RULES): boolean => {
    if ((card.value === 1 || card.value === 8) && !houseRules.allowCheckupWith1Or8) return false;
    if (card.value === 20 && !houseRules.allowCheckupWith20) return false;
    return true;
};

/**
 * Fisher-Yates shuffle
 */
export const shuffleDeck = (deck: WhotCard[], rng: () => number = Math.random): WhotCard[] => {
    const shuffled = [...deck];
    for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled;
};

/**
 * Deal cards to players (5 cards each)
 */
export const dealCards = (
    deck: WhotCard[],
    playerCount: number,
    cardsPerPlayer: number = 5
): { hands: WhotCard[][]; remainingDeck: WhotCard[]; startCard: WhotCard } => {
    const hands: WhotCard[][] = Array.from({ length: playerCount }, () => []);
    let deckIndex = 0;

    // Deal cardsPerPlayer cards to each player
    for (let cardNum = 0; cardNum < cardsPerPlayer; cardNum++) {
        for (let player = 0; player < playerCount; player++) {
            hands[player].push(deck[deckIndex++]);
        }
    }

    // Flip the top card of remaining deck as startCard (special card rules apply!)
    const startCard = deck[deckIndex++];

    return {
        hands,
        remainingDeck: deck.slice(deckIndex),
        startCard,
    };
};

// ==================== GAME RULES ====================

/**
 * Check if a card can be played on the current top card
 */
export const canPlayCard = (
    card: WhotCard,
    topCard: WhotCard,
    calledShape: WhotShape | null
): boolean => {
    // Whot card can always be played
    if (card.shape === 'whot') return true;

    // If a shape was called (after Whot), must match that shape
    if (calledShape) {
        return card.shape === calledShape;
    }

    // Match shape or value
    if (topCard.shape === 'whot') {
        // After Whot without called shape, any card can be played
        return true;
    }

    return card.shape === topCard.shape || card.value === topCard.value;
};

/**
 * Get all playable first cards from a hand
 */
export const getPlayableCards = (
    hand: WhotCard[],
    topCard: WhotCard,
    calledShape: WhotShape | null,
    pendingPicks: number,
    pendingPickType: PendingPickType = pendingPicks === 3 ? 'PICK_THREE' : pendingPicks > 0 ? 'PICK_TWO' : 'NONE',
    houseRules: HouseRules = DEFAULT_HOUSE_RULES
): WhotCard[] => {
    // Pick Two (2) defense if house rule allows it
    if (pendingPicks > 0 && pendingPickType === 'PICK_TWO') {
        return houseRules.defendPickTwo ? hand.filter(card => card.value === 2) : [];
    }

    // Pick Three (5) can be defended/reduced 1-for-1 with any 5s in hand
    if (pendingPicks > 0 && pendingPickType === 'PICK_THREE') {
        return hand.filter(card => card.value === 5);
    }

    return hand.filter(card => canPlayCard(card, topCard, calledShape));
};

/**
 * Count how many consecutive 8s (Suspensions) appear at the end of a combo
 */
const getTrailingEightCount = (combo: WhotCard[]): number => {
    let count = 0;
    for (let i = combo.length - 1; i >= 0; i--) {
        if (combo[i].value === 8) count++;
        else break;
    }
    return count;
};

/**
 * Check if a card keeps the turn with the current player so shape-chaining can continue
 */
export const doesCardKeepTurn = (comboSoFar: WhotCard[], playerCount: number): boolean => {
    if (comboSoFar.length === 0) return false;
    const prev = comboSoFar[comboSoFar.length - 1];

    if (prev.value === 1 || prev.value === 14) return true;
    if (prev.value === 2) return playerCount === 2;
    if (prev.value === 8) {
        if (playerCount === 2) return true;
        // In 3+ players, 8 only brings the turn back to you if you stacked enough 8s to skip every opponent
        const trailingEights = getTrailingEightCount(comboSoFar);
        return trailingEights > 0 && trailingEights % playerCount === playerCount - 1;
    }

    return false;
};

/**
 * Check if `nextCard` can legally follow `comboSoFar` in the same turn
 */
export const canFollowInCombo = (
    comboSoFar: WhotCard[],
    nextCard: WhotCard,
    topCard: WhotCard,
    calledShape: WhotShape | null,
    pendingPicks: number,
    pendingPickType: PendingPickType,
    playerCount: number,
    houseRules: HouseRules = DEFAULT_HOUSE_RULES
): boolean => {
    if (comboSoFar.some(c => c.id === nextCard.id)) return false;

    if (comboSoFar.length === 0) {
        if (pendingPicks > 0 && pendingPickType === 'PICK_TWO') {
            return houseRules.defendPickTwo && nextCard.value === 2;
        }
        if (pendingPicks > 0 && pendingPickType === 'PICK_THREE') return nextCard.value === 5;
        return canPlayCard(nextCard, topCard, calledShape);
    }

    const prevCard = comboSoFar[comboSoFar.length - 1];

    // Whot (20) is strictly a combo finisher
    if (prevCard.value === 20) return false;

    // Defending Pick Two: can only chain more 2s
    if (pendingPicks > 0 && pendingPickType === 'PICK_TWO' && houseRules.defendPickTwo) {
        return nextCard.value === 2;
    }

    // Defending Pick Three: can only chain more 5s
    if (pendingPicks > 0 && pendingPickType === 'PICK_THREE') {
        return nextCard.value === 5;
    }

    // Pick Three (5) during normal turn: can only stack more 5s (next player has right to defend)
    if (prevCard.value === 5) {
        return nextCard.value === 5;
    }

    // Same-number chaining is always allowed (except after 20, handled above)
    if (nextCard.value === prevCard.value) {
        return true;
    }

    // Matching-shape continuation (or 20 finisher) is allowed only if prevCard keeps the turn
    if (doesCardKeepTurn(comboSoFar, playerCount)) {
        return nextCard.shape === prevCard.shape || nextCard.shape === 'whot';
    }

    return false;
};

/**
 * Get all cards in `hand` that can legally be added next to `comboSoFar`
 */
export const getNextPlayableInCombo = (
    hand: WhotCard[],
    comboSoFar: WhotCard[],
    topCard: WhotCard,
    calledShape: WhotShape | null,
    pendingPicks: number,
    pendingPickType: PendingPickType,
    playerCount: number,
    houseRules: HouseRules = DEFAULT_HOUSE_RULES
): WhotCard[] => {
    if (comboSoFar.length === 0) {
        return getPlayableCards(hand, topCard, calledShape, pendingPicks, pendingPickType, houseRules);
    }

    return hand.filter(card =>
        canFollowInCombo(comboSoFar, card, topCard, calledShape, pendingPicks, pendingPickType, playerCount, houseRules)
    );
};

/**
 * Check if a queued combo meets all requirements to be played (e.g. enough 5s to defend Pick Three)
 */
export const isComboReadyToPlay = (
    combo: WhotCard[],
    _pendingPicks: number,
    _pendingPickType: PendingPickType
): boolean => {
    return combo.length > 0;
};

/**
 * Get the effect of a card
 */
export const getCardEffect = (card: WhotCard): string => {
    switch (card.value) {
        case 1: return 'HOLD_ON'; // Play again
        case 2: return 'PICK_TWO'; // Next player picks 2 (no defense)
        case 5: return 'PICK_THREE'; // Next player picks 3 (can be neutralized by another 5)
        case 8: return 'SUSPENSION'; // Skip next player
        case 14: return 'GENERAL_MARKET'; // Everyone else picks 1, player plays again
        case 20: return 'WHOT'; // Wild card, choose shape
        default: return 'NONE';
    }
};

// ==================== GAME STATE MANAGEMENT ====================

/**
 * Initialize a new game
 */
export const initializeGame = (
    playerCount: number,
    humanPlayerName: string = 'You',
    startingPlayerIndex?: number,
    customSeed?: number,
    houseRules: HouseRules = DEFAULT_HOUSE_RULES,
    customAiNames?: string[],
    startingCards?: number
): WhotGameState => {
    const seed = customSeed !== undefined ? customSeed : Math.floor(Math.random() * 0xffffffff);
    const rng = createRng(seed);
    const deck = shuffleDeck(createDeck(houseRules), rng);
    const cardsPerPlayer = startingCards ?? (playerCount === 2 ? 7 : 5);
    const { hands, remainingDeck, startCard } = dealCards(deck, playerCount, cardsPerPlayer);

    const aiNames = customAiNames && customAiNames.length >= playerCount - 1
        ? customAiNames
        : ['Sadiq', 'Amaka', 'Tunde', 'Amina', 'Chinedu'];

    const players: WhotPlayer[] = hands.map((hand, i) => ({
        id: i,
        name: i === 0 ? humanPlayerName : aiNames[i - 1],
        hand,
        isAI: i !== 0,
        isHuman: i === 0,
    }));

    const firstIndex = startingPlayerIndex !== undefined
        ? ((startingPlayerIndex % playerCount) + playerCount) % playerCount
        : Math.floor(rng() * playerCount);

    const introEvents: AnimationEvent[] = [];
    for (let j = 0; j < 5; j++) {
        introEvents.push({
            type: 'reshuffle',
            fromPlayerIndex: -2,
            toPlayerIndex: -1,
            delay: j * 100,
        });
    }

    const dealStartDelay = 650;
    let dealStep = 0;
    for (let round = 0; round < cardsPerPlayer; round++) {
        for (let offset = 0; offset < playerCount; offset++) {
            const targetPlayer = (firstIndex + offset) % playerCount;
            introEvents.push({
                type: 'draw-card',
                fromPlayerIndex: -1,
                toPlayerIndex: targetPlayer,
                delay: dealStartDelay + dealStep * 65,
            });
            dealStep++;
        }
    }

    const flipDelay = dealStartDelay + dealStep * 65 + 150;
    introEvents.push({
        type: 'play-card',
        card: startCard,
        fromPlayerIndex: -1,
        toPlayerIndex: -1,
        delay: flipDelay,
    });

    let state: WhotGameState = {
        deck: remainingDeck,
        discardPile: [startCard],
        players,
        currentPlayerIndex: firstIndex,
        direction: 1,
        pendingPicks: 0,
        pendingPickType: 'NONE',
        calledShape: null,
        phase: 'playing',
        message: firstIndex === 0
            ? 'Your turn! Play a card or draw from the deck.'
            : `${players[firstIndex].name} starts!`,
        winner: null,
        lastAction: `Game started with ${startCard.shape} ${startCard.value}`,
        lastAnimationEvents: introEvents,
        aiLogs: [],
        seed,
        houseRules,
    };

    // Apply startCard's effect to the starting player
    const starterName = players[firstIndex].name;
    switch (startCard.value) {
        case 2:
            state.pendingPicks = 2;
            state.pendingPickType = 'PICK_TWO';
            state.message = `Started on Pick Two! ${starterName} must pick 2 cards.`;
            break;
        case 5:
            state.pendingPicks = 3;
            state.pendingPickType = 'PICK_THREE';
            state.message = `Started on Pick Three! ${starterName} must pick 3 or defend with 5.`;
            break;
        case 8:
            state.currentPlayerIndex = (firstIndex + 1) % playerCount;
            state.message = `Started on Suspension! ${starterName} is skipped — ${players[state.currentPlayerIndex].name}'s turn.`;
            break;
        case 14:
            state = applyGeneralMarketCount(state, firstIndex, 1, flipDelay + 450);
            state.message = `Started on General Market! Everyone else drew 1 — ${starterName}'s turn.`;
            break;
        default:
            break;
    }

    // Log starting card event
    state.aiLogs = [
        {
            turn: 0,
            playerName: 'Table',
            action: 'event',
            tableTopCard: `${startCard.shape} ${startCard.value}`,
            calledShape: null,
            pendingPicks: state.pendingPicks,
            hand: [],
            opponents: players.map(p => ({ name: p.name, cardCount: p.hand.length })),
            candidates: [],
            cardsLabel: `Start: ${startCard.shape} ${startCard.value}`,
            reason: `Starting player: ${starterName} | ${state.message}`,
        },
        ...state.aiLogs,
    ];

    return state;
};

/**
 * Draw a card from the deck (returns null if deck + discard pile are both empty)
 */
export const drawCard = (state: WhotGameState): { card: WhotCard | null; newState: WhotGameState; animationEvents: AnimationEvent[] } => {
    let newDeck = [...state.deck];
    let events: AnimationEvent[] = [];

    // If deck is empty, reshuffle discard pile (except top card)
    if (newDeck.length === 0) {
        const topCard = state.discardPile[state.discardPile.length - 1];
        const recyclable = state.discardPile.slice(0, -1);
        if (recyclable.length > 0) {
            newDeck = shuffleDeck(recyclable);
            state = {
                ...state,
                discardPile: [topCard],
                aiLogs: [
                    ...state.aiLogs,
                    {
                        turn: state.aiLogs.length,
                        playerName: 'Table',
                        action: 'event',
                        tableTopCard: `${topCard.shape} ${topCard.value}`,
                        calledShape: state.calledShape,
                        pendingPicks: state.pendingPicks,
                        hand: [],
                        opponents: state.players.map(p => ({ name: p.name, cardCount: p.hand.length })),
                        candidates: [],
                        cardsLabel: `Reshuffled ${recyclable.length} cards`,
                        reason: 'Deck ran out — discard pile reshuffled',
                    },
                ],
            };

            // Add reshuffle events (flurry of 6 card backs)
            for (let j = 0; j < 6; j++) {
                events.push({
                    type: 'reshuffle',
                    fromPlayerIndex: -2, // Pile
                    toPlayerIndex: -1,   // Deck
                    delay: j * 100, // Staggered
                });
            }
        }
    }

    if (newDeck.length === 0) {
        return {
            card: null,
            newState: {
                ...state,
                deck: newDeck,
            },
            animationEvents: events,
        };
    }

    const card = newDeck.pop()!;

    events.push({
        type: 'draw-card',
        card,
        fromPlayerIndex: -1, // Deck
        toPlayerIndex: state.currentPlayerIndex, // Expected recipient
        delay: events.length > 0 ? 800 : 0, // Wait for reshuffle to finish if it happened
    });

    return {
        card,
        newState: {
            ...state,
            deck: newDeck,
        },
        animationEvents: events,
    };
};

/**
 * Apply N rounds of General Market (each opponent draws `count` cards)
 */
const applyGeneralMarketCount = (
    state: WhotGameState,
    playedByIndex: number,
    count: number,
    baseDelay: number
): WhotGameState => {
    let newState = { ...state };
    const drawAnimations: AnimationEvent[] = [];
    let delayCounter = 0;

    for (let round = 0; round < count; round++) {
        for (let i = 0; i < state.players.length; i++) {
            if (i !== playedByIndex) {
                const { card, newState: updatedState, animationEvents } = drawCard(newState);
                newState = updatedState;
                if (!card) continue;
                newState.players = newState.players.map((p, idx) =>
                    idx === i ? { ...p, hand: [...p.hand, card] } : p
                );

                animationEvents.forEach(evt => {
                    drawAnimations.push({
                        ...evt,
                        toPlayerIndex: i,
                        delay: baseDelay + delayCounter * 220 + (evt.delay || 0),
                    });
                });

                delayCounter++;
            }
        }
    }

    newState.lastAnimationEvents = [
        ...(newState.lastAnimationEvents || []),
        ...drawAnimations,
    ];

    return newState;
};

/**
 * Give `count` cards immediately to a specific player (e.g. mid-combo Pick Two in 2-player)
 */
const applyImmediateDraw = (
    state: WhotGameState,
    targetPlayerIndex: number,
    count: number,
    baseDelay: number
): WhotGameState => {
    let newState = { ...state };
    const drawnCards: WhotCard[] = [];
    const drawAnimations: AnimationEvent[] = [];

    for (let i = 0; i < count; i++) {
        const { card, newState: updatedState, animationEvents } = drawCard(newState);
        newState = updatedState;
        if (!card) break;
        drawnCards.push(card);

        animationEvents.forEach(evt => {
            drawAnimations.push({
                ...evt,
                toPlayerIndex: targetPlayerIndex,
                delay: baseDelay + i * 180 + (evt.delay || 0),
            });
        });
    }

    newState.players = newState.players.map((p, idx) =>
        idx === targetPlayerIndex ? { ...p, hand: [...p.hand, ...drawnCards] } : p
    );
    newState.lastAnimationEvents = [
        ...(newState.lastAnimationEvents || []),
        ...drawAnimations,
    ];

    return newState;
};

/**
 * Play one or more chained cards in a single turn and apply accumulated effects
 */
export const playCombo = (
    state: WhotGameState,
    playerIndex: number,
    cards: WhotCard[],
    calledShape?: WhotShape
): WhotGameState => {
    if (cards.length === 0) return state;

    const player = state.players[playerIndex];
    const playedIds = new Set(cards.map(c => c.id));
    const newHand = player.hand.filter(c => !playedIds.has(c.id));

    const newPlayers = state.players.map((p, i) =>
        i === playerIndex ? { ...p, hand: newHand } : p
    );

    const playAnimations: AnimationEvent[] = cards.map((card, i) => ({
        type: 'play-card',
        card,
        fromPlayerIndex: playerIndex,
        toPlayerIndex: -1,
        delay: i * 900,
    }));

    let newState: WhotGameState = {
        ...state,
        players: newPlayers,
        discardPile: [...state.discardPile, ...cards],
        calledShape: null,
        pendingPicks: 0,
        pendingPickType: 'NONE',
        lastAnimationEvents: playAnimations,
    };

    const baseFollowDelay = cards.length * 900 + 300;

    // Check for winner
    if (newHand.length === 0) {
        return {
            ...newState,
            phase: 'game-over',
            winner: newPlayers[playerIndex],
            message: `${newPlayers[playerIndex].name} wins the round!`,
            lastAction: cards.length > 1
                ? `${player.name} dropped a ${cards.length}-card winning combo!`
                : `${player.name} played ${cards[0].shape} ${cards[0].value} and won!`,
        };
    }

    // Handle Pick Two defense / counter-stacking (when house rule allows)
    if (state.pendingPicks > 0 && state.pendingPickType === 'PICK_TWO' && state.houseRules.defendPickTwo) {
        const twosNeeded = Math.ceil(state.pendingPicks / 2);
        const twosPlayed = cards.filter(c => c.value === 2).length;
        const netTwos = twosPlayed - twosNeeded;

        if (netTwos < 0) {
            const remainingDraw = Math.abs(netTwos) * 2;
            newState = applyImmediateDraw(newState, playerIndex, remainingDraw, baseFollowDelay);
            newState.pendingPicks = 0;
            newState.pendingPickType = 'NONE';
            newState.message = `${player.name} blocked ${twosPlayed * 2} and drew ${remainingDraw}!`;
            newState.lastAction = `${player.name} partially defended Pick ${state.pendingPicks} (drew ${remainingDraw})`;
        } else if (netTwos === 0) {
            newState.pendingPicks = 0;
            newState.pendingPickType = 'NONE';
            newState.message = `${player.name} defended the Pick ${state.pendingPicks}!`;
            newState.lastAction = `${player.name} defended Pick ${state.pendingPicks} with ${twosPlayed}×2`;
        } else {
            const passedPicks = netTwos * 2;
            newState.pendingPicks = passedPicks;
            newState.pendingPickType = 'PICK_TWO';
            newState.message = `${player.name} defended & passed Pick ${passedPicks}! Next player must pick ${passedPicks} or defend with ${netTwos}×2.`;
            newState.lastAction = `${player.name} stacked Pick ${passedPicks}`;
        }

        newState.currentPlayerIndex = getNextPlayerIndex(state);
        return newState;
    }

    // Handle Pick Three defense / counter-stacking
    if (state.pendingPicks > 0 && state.pendingPickType === 'PICK_THREE') {
        const fivesNeeded = Math.ceil(state.pendingPicks / 3);
        const fivesPlayed = cards.filter(c => c.value === 5).length;
        const netFives = fivesPlayed - fivesNeeded;

        if (netFives < 0) {
            const remainingDraw = Math.abs(netFives) * 3;
            newState = applyImmediateDraw(newState, playerIndex, remainingDraw, baseFollowDelay);
            newState.pendingPicks = 0;
            newState.pendingPickType = 'NONE';
            newState.message = `${player.name} blocked ${fivesPlayed * 3} and drew ${remainingDraw}!`;
            newState.lastAction = `${player.name} partially defended Pick ${state.pendingPicks} (drew ${remainingDraw})`;
        } else if (netFives === 0) {
            newState.pendingPicks = 0;
            newState.pendingPickType = 'NONE';
            newState.message = `${player.name} defended the Pick ${state.pendingPicks}!`;
            newState.lastAction = `${player.name} defended Pick ${state.pendingPicks} with ${fivesPlayed}×5`;
        } else {
            const passedPicks = netFives * 3;
            newState.pendingPicks = passedPicks;
            newState.pendingPickType = 'PICK_THREE';
            newState.message = `${player.name} defended & passed Pick ${passedPicks}! Next player must pick ${passedPicks} or defend with ${netFives}×5.`;
            newState.lastAction = `${player.name} stacked Pick ${passedPicks}`;
        }

        newState.currentPlayerIndex = getNextPlayerIndex(state);
        return newState;
    }

    // Apply all General Markets (14s) in the combo
    const gmCount = cards.filter(c => c.value === 14).length;
    if (gmCount > 0) {
        newState = applyGeneralMarketCount(newState, playerIndex, gmCount, baseFollowDelay);
    }

    // Count trailing cards of the final value
    const lastCard = cards[cards.length - 1];
    let trailingSameCount = 0;
    for (let i = cards.length - 1; i >= 0; i--) {
        if (cards[i].value === lastCard.value) trailingSameCount++;
        else break;
    }

    // Handle mid-combo Pick Twos (e.g. 2-player: Square 2 -> Square 4)
    const totalTwos = cards.filter(c => c.value === 2).length;
    const trailingTwos = lastCard.value === 2 ? trailingSameCount : 0;
    const midComboTwos = totalTwos - trailingTwos;
    if (midComboTwos > 0) {
        const targetIdx = getNextPlayerIndex(state);
        const gmOffset = gmCount * (state.players.length - 1) * 220;
        newState = applyImmediateDraw(newState, targetIdx, midComboTwos * 2, baseFollowDelay + gmOffset);
    }

    const comboLabel = cards.length > 1 ? `${cards.length}-card combo! ` : '';
    const effect = getCardEffect(lastCard);

    switch (effect) {
        case 'HOLD_ON':
            newState.message = `${comboLabel}${player.name} played Hold On! Play again.`;
            newState.lastAction = `${player.name} played ${cards.length > 1 ? `${cards.length}-card combo ending in ` : ''}Hold On (1)`;
            // Turn index stays the same
            break;

        case 'GENERAL_MARKET':
            newState.message = `${comboLabel}${player.name} played General Market! Everyone else draws ${gmCount}... Play again.`;
            newState.lastAction = `${player.name} called General Market (×${gmCount})`;
            // Turn index stays the same
            break;

        case 'PICK_TWO': {
            const pickAmount = trailingTwos * 2;
            newState.pendingPicks = pickAmount;
            newState.pendingPickType = 'PICK_TWO';
            newState.message = `${comboLabel}Pick ${pickAmount}! Next player must pick up ${pickAmount} cards.`;
            newState.lastAction = `${player.name} played Pick ${pickAmount}`;
            newState.currentPlayerIndex = getNextPlayerIndex(state);
            break;
        }

        case 'PICK_THREE': {
            const pickAmount = trailingSameCount * 3;
            newState.pendingPicks = pickAmount;
            newState.pendingPickType = 'PICK_THREE';
            newState.message = `${comboLabel}Pick ${pickAmount}! Next player must pick ${pickAmount} or defend with ${trailingSameCount}×5.`;
            newState.lastAction = `${player.name} played Pick ${pickAmount}`;
            newState.currentPlayerIndex = getNextPlayerIndex(state);
            break;
        }

        case 'SUSPENSION': {
            const steps = trailingSameCount + 1;
            const playerCount = state.players.length;
            newState.currentPlayerIndex =
                ((state.currentPlayerIndex + state.direction * steps) % playerCount + playerCount) % playerCount;
            if (newState.currentPlayerIndex === playerIndex) {
                newState.message = `${comboLabel}${player.name} suspended everyone! Play again.`;
            } else {
                const skippedIdx = getNextPlayerIndex(state);
                newState.message = trailingSameCount > 1
                    ? `${comboLabel}${player.name} suspended ${trailingSameCount} players!`
                    : `${comboLabel}${state.players[skippedIdx].name} is suspended!`;
            }
            newState.lastAction = `${player.name} played Suspension (×${trailingSameCount})`;
            break;
        }

        case 'WHOT':
            if (calledShape) {
                newState.calledShape = calledShape;
                newState.message = `${comboLabel}${player.name} calls ${calledShape}!`;
                newState.lastAction = `${player.name} played Whot and called ${calledShape}`;
                newState.currentPlayerIndex = getNextPlayerIndex(state);
            } else if (player.isHuman) {
                newState.phase = 'choosing-shape';
                newState.message = 'Choose a shape!';
            } else {
                const bestShape = chooseBestShape(newHand);
                newState.calledShape = bestShape;
                newState.message = `${comboLabel}${player.name} calls ${bestShape}!`;
                newState.lastAction = `${player.name} played Whot and called ${bestShape}`;
                newState.currentPlayerIndex = getNextPlayerIndex(state);
            }
            break;

        default:
            newState.message = cards.length > 1
                ? `${player.name} dropped a ${cards.length}-card combo ending with ${lastCard.shape} ${lastCard.value}!`
                : `${player.name} played ${lastCard.shape} ${lastCard.value}`;
            newState.lastAction = cards.length > 1
                ? `${player.name} played ${cards.length}-card combo`
                : `${player.name} played ${lastCard.shape} ${lastCard.value}`;
            newState.currentPlayerIndex = getNextPlayerIndex(state);
    }

    return newState;
};

/**
 * Play a single card (wrapper around playCombo for compatibility)
 */
export const playCard = (
    state: WhotGameState,
    playerIndex: number,
    card: WhotCard,
    calledShape?: WhotShape
): WhotGameState => {
    return playCombo(state, playerIndex, [card], calledShape);
};

/**
 * Handle player drawing cards (for Pick Two or no playable cards)
 */
export const playerDrawCards = (
    state: WhotGameState,
    playerIndex: number,
    count: number = 1
): WhotGameState => {
    let newState = { ...state };
    const player = state.players[playerIndex];
    const drawnCards: WhotCard[] = [];
    const drawAnimations: AnimationEvent[] = [];

    for (let i = 0; i < count; i++) {
        const { card, newState: updatedState, animationEvents } = drawCard(newState);
        newState = updatedState;
        if (!card) break;
        drawnCards.push(card);

        // Add animations with stagger
        animationEvents.forEach(evt => {
            drawAnimations.push({
                ...evt,
                toPlayerIndex: playerIndex, // Ensure it draws to the correct player
                delay: i * 200 + (evt.delay || 0),
            });
        });
    }

    newState.players = newState.players.map((p, idx) =>
        idx === playerIndex ? { ...p, hand: [...p.hand, ...drawnCards] } : p
    );

    newState.lastAnimationEvents = drawAnimations;

    // Reset pending picks after accepting
    if (state.pendingPicks > 0) {
        newState.pendingPicks = 0;
        newState.pendingPickType = 'NONE';
        newState.message = `${player.name} picks up ${count} cards!`;
        newState.lastAction = `${player.name} picked up ${count} cards`;
    } else {
        newState.message = `${player.name} draws a card.`;
        newState.lastAction = `${player.name} drew a card`;
    }

    newState.currentPlayerIndex = getNextPlayerIndex(state);

    return newState;
};

/**
 * Get next player index based on direction
 */
export const getNextPlayerIndex = (state: WhotGameState): number => {
    const playerCount = state.players.length;
    return (state.currentPlayerIndex + state.direction + playerCount) % playerCount;
};

// ==================== AI LOGIC ====================

/**
 * Choose the best shape to call (for Whot card)
 * Tie-breaker: prefer shapes that contain an action/turn-keeper card (1, 14, 8, 2, 5)
 */
const chooseBestShape = (hand: WhotCard[]): WhotShape => {
    const realShapes: WhotShape[] = ['circle', 'triangle', 'cross', 'square', 'star'];
    const shapeCounts: Partial<Record<WhotShape, number>> = {};
    const actionBonus: Partial<Record<WhotShape, number>> = {};

    for (const s of realShapes) {
        shapeCounts[s] = 0;
        actionBonus[s] = 0;
    }

    for (const card of hand) {
        if (card.shape !== 'whot') {
            shapeCounts[card.shape] = (shapeCounts[card.shape] || 0) + 1;
            if ([1, 14].includes(card.value)) {
                actionBonus[card.shape] = (actionBonus[card.shape] || 0) + 2;
            } else if ([2, 5, 8].includes(card.value)) {
                actionBonus[card.shape] = (actionBonus[card.shape] || 0) + 1;
            }
        }
    }

    let bestShape: WhotShape = 'circle';
    let bestScore = -1;

    for (const shape of realShapes) {
        const count = shapeCounts[shape] || 0;
        const composite = count * 10 + (actionBonus[shape] || 0);
        if (composite > bestScore) {
            bestScore = composite;
            bestShape = shape;
        }
    }

    return bestShape;
};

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
