const assert = {
    equal(actual: unknown, expected: unknown, msg?: string) {
        if (actual !== expected) {
            throw new Error(`${msg ?? 'Assertion failed'}: expected ${String(expected)}, got ${String(actual)}`);
        }
    },
};
import { CardTracker } from '../src/services/cardTracker';
import { initializeGame, playCombo, playerDrawCards } from '../src/services/whotEngine';
import { getAIMove, AI_PROFILES } from '../src/services/whotAI';
import { AIDifficulty, DEFAULT_HOUSE_RULES } from '../src/services/whotTypes';

// 1. CardTracker Unit Tests
{
    const startCard = { id: 'card-0', shape: 'circle' as const, value: 1 };
    const ownHand = [
        { id: 'card-1', shape: 'circle' as const, value: 2 },
        { id: 'card-2', shape: 'triangle' as const, value: 3 },
    ];
    const tracker = new CardTracker(2, 5, startCard, DEFAULT_HOUSE_RULES);

    // Seen-card accounting: startCard (1) + ownHand (2) = 3 seen -> 51 unseen
    assert.equal(tracker.getUnseenPool(ownHand).length, 51, 'Initial unseen pool should be 51');
    assert.equal(tracker.getEstimatedHandSize(1), 5, 'Initial opponent hand size should be 5');

    // Opponent plays a card
    const oppCard = { id: 'card-3', shape: 'square' as const, value: 4 };
    tracker.onCardPlayed(1, oppCard);
    assert.equal(tracker.getEstimatedHandSize(1), 4, 'Opponent hand size should drop to 4');
    assert.equal(tracker.getUnseenPool(ownHand).length, 50, 'Unseen pool should drop to 50');

    // Opponent draws voluntarily when circle is active -> lacks circle
    tracker.onCardsDrawn(1, 1, 'circle', false);
    assert.equal(tracker.getEstimatedHandSize(1), 5, 'Opponent hand size should be 5');
    assert.equal(tracker.doesPlayerLackShape(1, 'circle'), true, 'Opponent should be flagged as lacking circle');

    // Opponent later plays a circle -> clears lacks-circle flag
    tracker.onCardPlayed(1, { id: 'card-4', shape: 'circle' as const, value: 7 });
    assert.equal(tracker.doesPlayerLackShape(1, 'circle'), false, 'Playing circle should clear lacks-circle flag');

    // Reshuffle resets seen set to only topDiscardCard + ownHand
    const topDiscard = { id: 'card-10', shape: 'star' as const, value: 5 };
    tracker.onReshuffle(topDiscard, ownHand);
    assert.equal(tracker.getUnseenPool(ownHand).length, 51, 'Reshuffle should reset unseen pool to 51');
    console.log('✓ CardTracker unit tests passed');
}

// 2. Easy plays at least one multi-card combo in a simulated game
{
    let sawEasyCombo = false;
    for (let seed = 1; seed <= 25 && !sawEasyCombo; seed++) {
        let state = initializeGame(2, 'Bot1', 0, seed, DEFAULT_HOUSE_RULES, ['Bot2'], 7);
        state.players[0].isAI = true;
        state.players[0].isHuman = false;
        let turns = 0;
        while (state.phase !== 'game-over' && turns < 150) {
            const pIdx = state.currentPlayerIndex;
            const move = getAIMove(state, pIdx, AI_PROFILES.easy);
            if (move.action === 'draw') {
                state = playerDrawCards(state, pIdx, state.pendingPicks > 0 ? state.pendingPicks : 1);
            } else if (move.cards) {
                if (move.cards.length >= 2) sawEasyCombo = true;
                state = playCombo(state, pIdx, move.cards, move.shape);
            }
            turns++;
        }
    }
    assert.equal(sawEasyCombo, true, 'Easy AI should play at least one multi-card combo');
    console.log('✓ Easy AI multi-card combo test passed');
}

// 3. Headless Simulation Harness (1,000 games per matchup, rotating seats)
const runMatchup = (diffA: AIDifficulty, diffB: AIDifficulty, games: number = 1000) => {
    let winsA = 0;
    let winsB = 0;
    for (let g = 0; g < games; g++) {
        const swap = g % 2 === 1;
        const p0Diff = swap ? diffB : diffA;
        const p1Diff = swap ? diffA : diffB;
        let state = initializeGame(2, 'AI-0', g % 2, 10000 + g, DEFAULT_HOUSE_RULES, ['AI-1'], 7);
        state.players[0].isAI = true;
        state.players[0].isHuman = false;

        let turns = 0;
        while (state.phase !== 'game-over' && turns < 250) {
            const pIdx = state.currentPlayerIndex;
            const profile = AI_PROFILES[pIdx === 0 ? p0Diff : p1Diff];
            const move = getAIMove(state, pIdx, profile);
            if (move.action === 'draw') {
                state = playerDrawCards(state, pIdx, state.pendingPicks > 0 ? state.pendingPicks : 1);
            } else if (move.cards) {
                state = playCombo(state, pIdx, move.cards, move.shape);
            }
            turns++;
        }

        if (state.winner) {
            const winnerIsA = (state.winner.id === 0 && !swap) || (state.winner.id === 1 && swap);
            if (winnerIsA) winsA++;
            else winsB++;
        }
    }
    const pctA = ((winsA / (winsA + winsB)) * 100).toFixed(1);
    console.log(`  ${diffA.toUpperCase()} vs ${diffB.toUpperCase()} (${games} games): ${diffA} ${pctA}% (${winsA}-${winsB})`);
};

console.log('\nRunning 1,000-game simulation harness...');
runMatchup('medium', 'easy', 1000);
runMatchup('hard', 'medium', 1000);
runMatchup('extreme', 'hard', 1000);
runMatchup('extreme', 'medium', 1000);
