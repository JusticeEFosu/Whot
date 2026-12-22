import React, { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import './WhotStyles.css';
import { LobbyScreen } from './components/LobbyScreen';
import {
    WhotCard,
    WhotShape,
    WhotGameState,
    AnimationEvent,
    SHAPE_SYMBOLS,
    HouseRules,
    DEFAULT_HOUSE_RULES,
    AIDifficulty,
} from './services/whotTypes';
import {
    initializeGame,
    playCombo,
    playerDrawCards,
    getNextPlayableInCombo,
    isComboReadyToPlay,
    canCheckupWithCard,
    executeAITurn,
} from './services/whotLogic';
import { WhotMultiplayerClient, RoomPlayerInfo, getSavedRoomCode, clearSavedRoomCode } from './services/whotMultiplayer';
import { whotSound } from './services/whotSound';

const rotateStateForSeat = (state: WhotGameState, mySeat: number): WhotGameState => {
    const n = state.players.length;
    if (mySeat <= 0 || n === 0) return state;
    const rotateIdx = (idx: number) => (idx - mySeat + n) % n;
    const rotatedPlayers = Array.from({ length: n }, (_, i) => state.players[(mySeat + i) % n]);
    return {
        ...state,
        players: rotatedPlayers,
        currentPlayerIndex: rotateIdx(state.currentPlayerIndex),
        winner: state.winner ? rotatedPlayers.find(p => p.id === state.winner!.id) ?? state.winner : null,
        lastAnimationEvents: state.lastAnimationEvents.map(ev => ({
            ...ev,
            fromPlayerIndex: ev.fromPlayerIndex >= 0 ? rotateIdx(ev.fromPlayerIndex) : ev.fromPlayerIndex,
            toPlayerIndex: ev.toPlayerIndex !== undefined && ev.toPlayerIndex >= 0 ? rotateIdx(ev.toPlayerIndex) : ev.toPlayerIndex,
        })),
    };
};

interface WhotGameProps {
    onWin?: (amount: number) => void;
    onLoss?: (amount: number) => void;
    balance?: number;
}

// ==================== CARD COMPONENT ====================
const Card: React.FC<{
    card: WhotCard;
    isPlayable?: boolean;
    showHint?: boolean;
    isSelected?: boolean;
    comboOrder?: number;
    onClick?: () => void;
    faceDown?: boolean;
    small?: boolean;
    index?: number;
}> = ({ card, isPlayable, showHint = true, isSelected, comboOrder, onClick, faceDown, small, index = 0 }) => {
    const imageSrc = faceDown
        ? '/assets/games/whot/card_back.png'
        : `/assets/games/whot/${card.shape}_${card.value}.png`;

    const playableClass = isPlayable && showHint ? 'whot-card--playable' : '';
    const selectedClass = isSelected ? 'whot-card--selected' : '';
    const disabledClass = !isPlayable && !isSelected && onClick && showHint ? 'whot-card--disabled' : '';
    const sizeClass = small ? 'whot-card--small' : 'whot-card--normal';
    const canInteract = Boolean(onClick && (isPlayable || isSelected));

    return (
        <motion.div
            initial={faceDown ? { scale: 0.8, opacity: 0 } : { scale: 0.8, opacity: 0 }}
            animate={{
                scale: isSelected ? 1.04 : 1,
                y: 0,
                opacity: 1,
            }}
            whileHover={canInteract ? { scale: 1.08, y: -8, zIndex: 50 } : undefined}
            whileTap={canInteract ? { scale: 0.95 } : undefined}
            transition={{ type: 'spring', stiffness: 400, damping: 25 }}
            className={`whot-card ${sizeClass} ${playableClass} ${selectedClass} ${disabledClass}`}
            onClick={canInteract ? onClick : undefined}
            style={{
                backgroundImage: `url(${imageSrc})`,
                backgroundSize: 'contain',
                backgroundRepeat: 'no-repeat',
                backgroundPosition: 'center',
                backgroundColor: 'white',
            }}
        >
            {comboOrder && comboOrder > 0 && (
                <span className="whot-card__badge">{comboOrder}</span>
            )}
            <span className="sr-only">{card.shape} {card.value}</span>
        </motion.div>
    );
};

// ==================== FLYING CARD (ANIMATION) ====================
const FlyingCard: React.FC<{
    event: AnimationEvent;
    playerRefs: React.MutableRefObject<Record<number, HTMLDivElement | null>>;
    deckRef: React.RefObject<HTMLDivElement | null>;
    discardRef: React.RefObject<HTMLDivElement | null>;
    tableRef: React.RefObject<HTMLDivElement | null>;
    onComplete: () => void;
}> = ({ event, playerRefs, deckRef, discardRef, tableRef, onComplete }) => {
    const [coords, setCoords] = useState<{ from: { x: number; y: number }; to: { x: number; y: number } } | null>(null);

    useEffect(() => {
        const tableRect = tableRef.current?.getBoundingClientRect();
        if (!tableRect) { onComplete(); return; }

        let fromEl: HTMLDivElement | null = null;
        let toEl: HTMLDivElement | null = null;

        if (event.type === 'play-card') {
            fromEl = event.fromPlayerIndex === -1
                ? deckRef.current
                : playerRefs.current[event.fromPlayerIndex] || null;
            toEl = discardRef.current;
        } else if (event.type === 'reshuffle') {
            fromEl = discardRef.current;
            toEl = deckRef.current;
        } else {
            fromEl = deckRef.current;
            toEl = event.toPlayerIndex !== undefined ? playerRefs.current[event.toPlayerIndex] || null : null;
        }

        if (!fromEl || !toEl) { onComplete(); return; }

        const fromRect = fromEl.getBoundingClientRect();
        const toRect = toEl.getBoundingClientRect();

        setCoords({
            from: {
                x: fromRect.left + fromRect.width / 2 - tableRect.left,
                y: fromRect.top + fromRect.height / 2 - tableRect.top,
            },
            to: {
                x: toRect.left + toRect.width / 2 - tableRect.left,
                y: toRect.top + toRect.height / 2 - tableRect.top,
            },
        });
    }, [event, playerRefs, deckRef, discardRef, tableRef, onComplete]);

    if (!coords) return null;

    const isFaceDown = event.type === 'draw-card' || event.type === 'reshuffle';
    const imageSrc = isFaceDown
        ? '/assets/games/whot/card_back.png'
        : `/assets/games/whot/${event.card?.shape}_${event.card?.value}.png`;

    return (
        <motion.div
            className="whot-flying-card"
            initial={{
                x: coords.from.x - 30,
                y: coords.from.y - 45,
                scale: 0.6,
                opacity: 1,
                rotate: 0,
            }}
            animate={{
                x: coords.to.x - 30,
                y: coords.to.y - 45,
                scale: 1,
                opacity: 1,
                rotate: event.type === 'play-card' ? 360 : event.type === 'reshuffle' ? -360 : 0,
            }}
            exit={{ opacity: 0, scale: 0.5 }}
            transition={{
                duration: event.type === 'play-card' ? 0.8 : 0.35,
                ease: [0.22, 1, 0.36, 1],
            }}
            onAnimationComplete={onComplete}
            style={{
                backgroundImage: `url(${imageSrc})`,
                backgroundSize: 'contain',
                backgroundRepeat: 'no-repeat',
                backgroundPosition: 'center',
                backgroundColor: 'white',
            }}
        />
    );
};

// ==================== SHAPE SELECTOR MODAL ====================
const ShapeSelector: React.FC<{ onSelect: (shape: WhotShape) => void; onCancel: () => void }> = ({ onSelect, onCancel }) => {
    const shapes: WhotShape[] = ['circle', 'triangle', 'cross', 'square', 'star'];

    return (
        <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/20 flex items-start justify-center pt-16 z-50"
        >
            <motion.div
                initial={{ scale: 0.85, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                className="bg-gray-800/95 rounded-2xl p-5 border border-gray-600 shadow-2xl"
            >
                <h3 className="text-lg font-bold text-white text-center mb-3">Choose a Shape</h3>
                <div className="grid grid-cols-3 gap-3">
                    {shapes.map(shape => (
                        <motion.button
                            key={shape}
                            whileHover={{ scale: 1.08 }}
                            whileTap={{ scale: 0.95 }}
                            className="p-2 rounded-xl transition-colors flex flex-col items-center gap-1 hover:bg-white/10"
                            onClick={() => onSelect(shape)}
                        >
                            <img
                                src={`/assets/games/whot/${shape}.png`}
                                alt={shape}
                                className="w-12 h-12 object-contain drop-shadow-lg"
                            />
                            <span className="text-white text-[10px] font-bold uppercase">{shape}</span>
                        </motion.button>
                    ))}
                </div>
                <button
                    type="button"
                    onClick={onCancel}
                    className="mt-4 w-full py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold uppercase tracking-wider transition-colors"
                >
                    ← Back / Cancel
                </button>
            </motion.div>
        </motion.div>
    );
};

const AI_AVATAR_COLORS = [
    'linear-gradient(135deg, #3b82f6, #1d4ed8)',
    'linear-gradient(135deg, #ec4899, #be185d)',
    'linear-gradient(135deg, #f59e0b, #b45309)',
    'linear-gradient(135deg, #10b981, #047857)',
    'linear-gradient(135deg, #8b5cf6, #6d28d9)',
];

// ==================== AI SEAT COMPONENT ====================
const AIPlayerSeat: React.FC<{
    player: { id: number; name: string; hand: WhotCard[] };
    wins: number;
    isActive: boolean;
    seatClass: string;
    refCallback: (el: HTMLDivElement | null) => void;
}> = ({ player, wins, isActive, seatClass, refCallback }) => {
    const isLastCard = player.hand.length === 1;
    const avatarBg = AI_AVATAR_COLORS[(player.id - 1) % AI_AVATAR_COLORS.length];

    return (
        <div
            ref={refCallback}
            className={`whot-seat ${seatClass} ${isActive ? 'whot-seat--active' : 'whot-seat--inactive'}`}
        >
            <div className="whot-seat__avatar" style={{ background: avatarBg }}>
                {player.name.charAt(0)}
                {isActive && (
                    <motion.span
                        className="whot-seat__turn-ring"
                        animate={{ scale: [1, 1.25, 1], opacity: [0.9, 0.3, 0.9] }}
                        transition={{ repeat: Infinity, duration: 1.2 }}
                    />
                )}
            </div>

            <div className="whot-seat__info">
                <div className="whot-seat__name-row">
                    <span className="whot-seat__name">{player.name}</span>
                    {wins > 0 && <span className="whot-seat__wins">★{wins}</span>}
                </div>
                <div className="whot-seat__meta">
                    <span className="whot-seat__cards-pill">
                        {player.hand.length} {player.hand.length === 1 ? 'card' : 'cards'}
                    </span>
                </div>
            </div>

            {isLastCard && (
                <motion.div
                    animate={{ scale: [1, 1.12, 1] }}
                    transition={{ repeat: Infinity, duration: 1 }}
                    className="whot-checkup"
                >
                    LAST!
                </motion.div>
            )}
        </div>
    );
};

const TRIBE_NAMES: [string, string][] = [
    ['Sadiq', 'Amina'],   // Hausa (M, F)
    ['Chinedu', 'Amaka'], // Igbo (M, F)
    ['Tunde', 'Funke'],   // Yoruba (M, F)
];

const pickSessionAINames = (): string[] => {
    const picked = TRIBE_NAMES.map(pair => pair[Math.random() < 0.5 ? 0 : 1]);
    for (let i = picked.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [picked[i], picked[j]] = [picked[j], picked[i]];
    }
    return picked;
};

const getCookieName = (): string => {
    if (typeof document === 'undefined') return '';
    const match = document.cookie.match(/(?:^|;\s*)whot_player_name=([^;]*)/);
    return match ? decodeURIComponent(match[1]) : '';
};

const setCookieName = (name: string) => {
    if (typeof document === 'undefined') return;
    document.cookie = `whot_player_name=${encodeURIComponent(name)}; path=/; max-age=31536000; SameSite=Lax`;
};

// ==================== MAIN GAME COMPONENT ====================
const WhotGame: React.FC<WhotGameProps> = () => {
    // Setup & session state
    const [playerCount, setPlayerCount] = useState(2);
    const [aiDifficulty, setAiDifficulty] = useState<AIDifficulty>('hard');
    const [startingCards, setStartingCards] = useState(7);
    const [playerName, setPlayerName] = useState<string>(() => getCookieName());
    const [houseRules, setHouseRules] = useState<HouseRules>(DEFAULT_HOUSE_RULES);
    const [showHouseRules, setShowHouseRules] = useState(false);
    const [sessionScores, setSessionScores] = useState<Record<number, number>>({});
    const [mpScores, setMpScores] = useState<Record<'2p' | '3p' | '4p', Record<string, number>>>(() => {
        const empty = { '2p': {}, '3p': {}, '4p': {} };
        if (typeof localStorage === 'undefined') return empty;
        try {
            const raw = localStorage.getItem('whot_mp_scores');
            if (!raw) return empty;
            const parsed = JSON.parse(raw);
            return {
                '2p': parsed['2p'] || {},
                '3p': parsed['3p'] || {},
                '4p': parsed['4p'] || {},
            };
        } catch {
            return empty;
        }
    });
    const [lastWinnerIndex, setLastWinnerIndex] = useState<number | null>(null);
    const [sessionAINames, setSessionAINames] = useState<string[]>(() => pickSessionAINames());

    useEffect(() => {
        if (typeof localStorage === 'undefined') return;
        try {
            localStorage.setItem('whot_mp_scores', JSON.stringify(mpScores));
        } catch { /* ignore */ }
    }, [mpScores]);

    // Online multiplayer state
    const [isOnline, setIsOnline] = useState(false);
    const [roomCode, setRoomCode] = useState('');
    const [roomPlayers, setRoomPlayers] = useState<RoomPlayerInfo[]>([]);
    const [hostId, setHostId] = useState<string | null>(null);
    const [connectionStatus, setConnectionStatus] = useState<'idle' | 'connecting' | 'connected' | 'closed' | 'error'>('idle');
    const mpClientRef = useRef<WhotMultiplayerClient | null>(null);
    const lastMoveSeqRef = useRef<number>(-1);
    const [turnSecondsLeft, setTurnSecondsLeft] = useState<number | null>(null);
    const [showOnlineHint, setShowOnlineHint] = useState(false);
    const [isMuted, setIsMuted] = useState<boolean>(() => whotSound.isMuted());

    useEffect(() => {
        setCookieName(playerName);
    }, [playerName]);

    // Game state
    const [gameState, setGameState] = useState<WhotGameState | null>(null);
    const [comboQueue, setComboQueue] = useState<WhotCard[]>([]);
    const [showShapePicker, setShowShapePicker] = useState(false);
    const [isProcessing, setIsProcessing] = useState(false);
    const [isAnimating, setIsAnimating] = useState(false);
    const [isDeckShuffling, setIsDeckShuffling] = useState(false);
    const hasHandledEnd = useRef(false);

    // Refs for animation positioning
    const playerRefs = useRef<Record<number, HTMLDivElement | null>>({});
    const deckRef = useRef<HTMLDivElement | null>(null);
    const discardRef = useRef<HTMLDivElement | null>(null);
    const tableRef = useRef<HTMLDivElement | null>(null);

    // Animation queue state
    const [flyingEvents, setFlyingEvents] = useState<AnimationEvent[]>([]);
    const [pendingState, setPendingState] = useState<WhotGameState | null>(null);
    const [animatedTopCard, setAnimatedTopCard] = useState<WhotCard | null>(null);
    const [comboStepCount, setComboStepCount] = useState(0);
    const [comboCallout, setComboCallout] = useState<{
        text: string;
        tier: 'double' | 'triple' | 'mega' | 'godlike' | 'penalty';
    } | null>(null);
    const [screenShake, setScreenShake] = useState<'none' | 'light' | 'heavy'>('none');

    const phase = gameState?.phase || 'setup';
    const animTimersRef = useRef<number[]>([]);

    const clearAnimTimers = useCallback(() => {
        animTimersRef.current.forEach(id => window.clearTimeout(id));
        animTimersRef.current = [];
    }, []);

    // ==================== ANIMATION ORCHESTRATOR ====================
    const applyStateWithAnimation = useCallback((newState: WhotGameState) => {
        clearAnimTimers();
        setFlyingEvents([]);

        const events = newState.lastAnimationEvents || [];
        if (events.length === 0) {
            setGameState(newState);
            setIsAnimating(false);
            return;
        }

        setIsAnimating(true);
        setPendingState(newState);
        setAnimatedTopCard(null);
        setComboStepCount(0);
        setComboCallout(null);

        // Check if a reshuffle is happening
        if (events.some(e => e.type === 'reshuffle')) {
            setIsDeckShuffling(true);
            animTimersRef.current.push(window.setTimeout(() => setIsDeckShuffling(false), 1200));
        }

        const playEvents = events.filter(e => e.type === 'play-card');
        const maxDelay = Math.max(...events.map(e => e.delay || 0));

        events.forEach((event) => {
            const delay = event.delay || 0;
            animTimersRef.current.push(window.setTimeout(() => {
                setFlyingEvents(prev => [...prev, event]);
            }, delay));

            // Update visible discard pile card-by-card as each played card lands
            if (event.type === 'play-card' && event.card) {
                const landedCard = event.card;
                const playIdx = playEvents.indexOf(event);
                animTimersRef.current.push(window.setTimeout(() => {
                    whotSound.playCardSnap();
                    setAnimatedTopCard(landedCard);
                    if (playEvents.length > 1) {
                        setComboStepCount(playIdx + 1);
                    }
                }, delay + 780));
            }
        });

        // Trigger combo callout & screen shake when the final played card lands
        if (playEvents.length >= 2 || newState.pendingPicks >= 4) {
            const lastPlayDelay = playEvents.length > 0
                ? Math.max(...playEvents.map(e => e.delay || 0))
                : 0;

            setTimeout(() => {
                const count = playEvents.length;
                const isWin = newState.phase === 'game-over';

                let callout: { text: string; tier: 'double' | 'triple' | 'mega' | 'godlike' | 'penalty' } | null = null;
                let shake: 'none' | 'light' | 'heavy' = 'none';

                if (isWin && count >= 3) {
                    callout = { text: `UNSTOPPABLE! ${count}x WIN!`, tier: 'godlike' };
                    shake = 'heavy';
                } else if (count >= 6) {
                    callout = { text: `GODLIKE ${count}x COMBO!`, tier: 'godlike' };
                    shake = 'heavy';
                } else if (count >= 4) {
                    callout = { text: `MEGA COMBO! ${count}x`, tier: 'mega' };
                    shake = 'heavy';
                } else if (count === 3) {
                    callout = { text: 'TRIPLE COMBO!', tier: 'triple' };
                    shake = 'light';
                } else if (newState.pendingPicks >= 6) {
                    callout = { text: `PICK ${newState.pendingPicks}!`, tier: 'penalty' };
                    shake = 'heavy';
                } else if (newState.pendingPicks >= 4) {
                    callout = { text: `PICK ${newState.pendingPicks}!`, tier: 'penalty' };
                    shake = 'light';
                } else if (count === 2) {
                    callout = { text: 'DOUBLE!', tier: 'double' };
                }

                if (callout) {
                    setComboCallout(callout);
                    setTimeout(() => setComboCallout(null), 1500);
                }
                if (shake !== 'none') {
                    setScreenShake(shake);
                    setTimeout(() => setScreenShake('none'), 450);
                }
            }, lastPlayDelay + 780);
        }

        // After all animations + flight time, apply the real state
        animTimersRef.current.push(window.setTimeout(() => {
            setFlyingEvents([]);
            setAnimatedTopCard(null);
            setComboStepCount(0);
            setGameState(newState);
            setPendingState(null);
            setIsAnimating(false);
        }, maxDelay + 900));
    }, [clearAnimTimers]);

    const connectToRoom = useCallback((code: string) => {
        if (!mpClientRef.current) {
            mpClientRef.current = new WhotMultiplayerClient();
        }
        setRoomCode(code);
        mpClientRef.current.connect(
            code,
            playerName.trim() || 'You',
            (msg) => {
                if (msg.type === 'ROOM_STATE') {
                    setRoomPlayers(msg.players);
                    setHostId(msg.hostId);
                } else if (msg.type === 'PREPARE_MATCH') {
                    hasHandledEnd.current = false;
                    setComboQueue([]);
                    setShowShapePicker(false);
                    const n = msg.players.length;
                    const rotatedPlayers = Array.from({ length: n }, (_, i) => {
                        const p = msg.players[(msg.mySeat + i) % n];
                        return { id: p.seatIndex, name: p.name, hand: [], isAI: false, isHuman: i === 0 };
                    });
                    setGameState({
                        deck: [],
                        discardPile: [{ id: 'placeholder', shape: 'whot', value: 20 }],
                        players: rotatedPlayers,
                        currentPlayerIndex: 0,
                        direction: 1,
                        pendingPicks: 0,
                        pendingPickType: 'NONE',
                        calledShape: null,
                        phase: 'playing',
                        message: 'Shuffling & dealing...',
                        winner: null,
                        lastAction: '',
                        lastAnimationEvents: [],
                        aiLogs: [],
                        seed: 0,
                        houseRules: msg.houseRules,
                    });
                    requestAnimationFrame(() => mpClientRef.current?.ready());
                } else if (msg.type === 'GAME_STATE') {
                    if (msg.state.moveSeq !== undefined && msg.state.moveSeq === lastMoveSeqRef.current) {
                        return;
                    }
                    lastMoveSeqRef.current = msg.state.moveSeq ?? -1;
                    if (msg.state.scores) {
                        setSessionScores(msg.state.scores);
                    }
                    hasHandledEnd.current = false;
                    setComboQueue([]);
                    setShowShapePicker(false);
                    const rotated = rotateStateForSeat(msg.state, msg.mySeat);
                    const isNewDeal = rotated.lastAnimationEvents?.some(e => e.type === 'reshuffle');
                    if (isNewDeal) {
                        setGameState({
                            ...rotated,
                            players: rotated.players.map(p => ({ ...p, hand: [] })),
                            phase: 'playing',
                            message: 'Shuffling & dealing...',
                        });
                        window.setTimeout(() => applyStateWithAnimation(rotated), 50);
                    } else {
                        applyStateWithAnimation(rotated);
                    }
                }
            },
            (status) => setConnectionStatus(status)
        );
    }, [playerName, applyStateWithAnimation]);

    const handleCreateRoom = useCallback(() => {
        const code = String(Math.floor(1000 + Math.random() * 9000));
        connectToRoom(code);
    }, [connectToRoom]);

    const handleJoinRoom = useCallback((code: string) => {
        if (code.length === 4) connectToRoom(code);
    }, [connectToRoom]);

    const handleLeaveRoom = useCallback(() => {
        mpClientRef.current?.disconnect();
        clearSavedRoomCode();
        lastMoveSeqRef.current = -1;
        setRoomPlayers([]);
        setHostId(null);
        setConnectionStatus('idle');
    }, []);

    // ==================== GAME ACTIONS ====================
    const startGame = useCallback(() => {
        if (isOnline && mpClientRef.current) {
            if (gameState && gameState.phase === 'game-over') {
                mpClientRef.current.playAgain();
            } else {
                mpClientRef.current.startGame(houseRules, clampedStartingCards);
            }
            return;
        }
        hasHandledEnd.current = false;
        const isNewSession = !gameState || gameState.phase === 'setup';
        const activeAINames = isNewSession ? pickSessionAINames() : sessionAINames;
        if (isNewSession) {
            setSessionAINames(activeAINames);
        }
        const startingPlayerIndex = lastWinnerIndex !== null
            ? (lastWinnerIndex + 1) % playerCount
            : undefined;
        const rawGame = initializeGame(
            playerCount,
            playerName.trim() || 'You',
            startingPlayerIndex,
            undefined,
            houseRules,
            activeAINames,
            clampedStartingCards
        );
        const newGame: WhotGameState = { ...rawGame, aiDifficulty };
        setComboQueue([]);
        setShowShapePicker(false);
        setAnimatedTopCard(null);
        setIsProcessing(false);
        setGameState({
            ...newGame,
            players: newGame.players.map(p => ({ ...p, hand: [] })),
            phase: 'playing',
            message: 'Shuffling & dealing...',
        });
        setTimeout(() => {
            applyStateWithAnimation(newGame);
        }, 50);
    }, [isOnline, startingCards, gameState, sessionAINames, playerCount, aiDifficulty, playerName, houseRules, lastWinnerIndex, applyStateWithAnimation]);

    const handleExitToLobby = useCallback(() => {
        clearSavedRoomCode();
        setGameState(null);
        setComboQueue([]);
        setShowShapePicker(false);
        setAnimatedTopCard(null);
        setIsProcessing(false);
    }, []);

    const handleToggleComboCard = useCallback((card: WhotCard) => {
        if (!gameState || isProcessing || isAnimating) return;
        if (gameState.currentPlayerIndex !== 0) return;

        const existingIndex = comboQueue.findIndex(c => c.id === card.id);
        if (existingIndex !== -1) {
            // Clicking an already-selected card trims the queue back to before that card
            setComboQueue(prev => prev.slice(0, existingIndex));
            return;
        }

        const topCard = gameState.discardPile[gameState.discardPile.length - 1];
        const nextAllowed = getNextPlayableInCombo(
            gameState.players[0].hand,
            comboQueue,
            topCard,
            gameState.calledShape,
            gameState.pendingPicks,
            gameState.pendingPickType,
            gameState.players.length,
            gameState.houseRules
        );

        if (!nextAllowed.some(c => c.id === card.id)) return;

        // 1-tap auto-drop: if starting a play and no card can follow it, play immediately
        if (comboQueue.length === 0) {
            const followUps = getNextPlayableInCombo(
                gameState.players[0].hand,
                [card],
                topCard,
                gameState.calledShape,
                gameState.pendingPicks,
                gameState.pendingPickType,
                gameState.players.length,
                gameState.houseRules
            );
            if (followUps.length === 0) {
                const isWinningDrop = gameState.players[0].hand.length === 1;
                if (isWinningDrop && !canCheckupWithCard(card, gameState.houseRules)) {
                    setComboQueue([card]);
                    return;
                }
                if (card.value === 20 && !isWinningDrop) {
                    setComboQueue([card]);
                    setShowShapePicker(true);
                    return;
                }
                if (isOnline && mpClientRef.current) {
                    mpClientRef.current.playCombo([card]);
                    return;
                }
                const rawNext = playCombo(gameState, 0, [card]);
                applyStateWithAnimation(rawNext);
                return;
            }
        }

        setComboQueue(prev => [...prev, card]);
    }, [gameState, comboQueue, isProcessing, isAnimating, isOnline, applyStateWithAnimation]);

    const handleClearCombo = useCallback(() => {
        setComboQueue([]);
        setShowShapePicker(false);
    }, []);

    const appendHumanLog = useCallback((
        prevState: WhotGameState,
        nextState: WhotGameState,
        action: 'play' | 'draw',
        cardsLabel: string,
        drawnCards?: string[],
        voluntaryDraw?: boolean
    ): WhotGameState => {
        const topCard = prevState.discardPile[prevState.discardPile.length - 1];
        const human = prevState.players[0];
        return {
            ...nextState,
            aiLogs: [
                ...nextState.aiLogs,
                {
                    turn: nextState.aiLogs.length,
                    playerName: human.name,
                    action,
                    tableTopCard: `${topCard.shape} ${topCard.value}`,
                    calledShape: prevState.calledShape,
                    pendingPicks: prevState.pendingPicks,
                    hand: human.hand.map(c => `${c.shape} ${c.value}`),
                    opponents: prevState.players
                        .filter((_, i) => i !== 0)
                        .map(p => ({ name: p.name, cardCount: p.hand.length })),
                    candidates: [],
                    cardsLabel,
                    reason: action === 'draw'
                        ? (voluntaryDraw ? 'Human voluntary draw (had legal plays)' : 'Human forced draw')
                        : 'Human play',
                    drawnCards,
                    voluntaryDraw,
                },
            ],
        };
    }, []);

    const handlePlayQueuedCombo = useCallback(() => {
        if (!gameState || isProcessing || isAnimating || comboQueue.length === 0) return;
        if (gameState.currentPlayerIndex !== 0) return;
        if (!isComboReadyToPlay(comboQueue, gameState.pendingPicks, gameState.pendingPickType)) return;

        const lastCard = comboQueue[comboQueue.length - 1];
        const isWinningDrop = comboQueue.length === gameState.players[0].hand.length;

        if (lastCard.shape === 'whot' && !isWinningDrop) {
            setShowShapePicker(true);
            return;
        }

        if (isOnline && mpClientRef.current) {
            mpClientRef.current.playCombo(comboQueue);
            setComboQueue([]);
            return;
        }
        const rawNext = playCombo(gameState, 0, comboQueue);
        const cardsLabel = comboQueue.map(c => `${c.shape} ${c.value}`).join(' -> ');
        const newState = appendHumanLog(gameState, rawNext, 'play', cardsLabel);
        applyStateWithAnimation(newState);
        setComboQueue([]);
        setShowShapePicker(false);
    }, [gameState, comboQueue, isProcessing, isAnimating, applyStateWithAnimation, appendHumanLog]);

    const handleShapeSelect = useCallback((shape: WhotShape) => {
        if (!gameState || comboQueue.length === 0) return;
        if (isOnline && mpClientRef.current) {
            mpClientRef.current.playCombo(comboQueue, shape);
            setShowShapePicker(false);
            setComboQueue([]);
            return;
        }
        const rawNext = playCombo(gameState, 0, comboQueue, shape);
        const cardsLabel = `${comboQueue.map(c => `${c.shape} ${c.value}`).join(' -> ')} (called ${shape})`;
        const newState = appendHumanLog(gameState, rawNext, 'play', cardsLabel);
        applyStateWithAnimation(newState);
        setComboQueue([]);
        setShowShapePicker(false);
    }, [gameState, comboQueue, applyStateWithAnimation, appendHumanLog]);

    const handleDrawCard = useCallback(() => {
        if (!gameState || isProcessing || isAnimating) return;
        if (gameState.currentPlayerIndex !== 0) return;

        if (isOnline && mpClientRef.current) {
            mpClientRef.current.draw();
            return;
        }
        const drawCount = gameState.pendingPicks > 0 ? gameState.pendingPicks : 1;
        const topCard = gameState.discardPile[gameState.discardPile.length - 1];
        const hadLegalPlays = getNextPlayableInCombo(
            gameState.players[0].hand,
            [],
            topCard,
            gameState.calledShape,
            gameState.pendingPicks,
            gameState.pendingPickType,
            gameState.players.length
        ).length > 0;
        const rawNext = playerDrawCards(gameState, 0, drawCount);
        const drawnCards = rawNext.players[0].hand
            .slice(gameState.players[0].hand.length)
            .map(c => `${c.shape} ${c.value}`);
        const cardsLabel = `Drew ${drawCount} ${drawCount === 1 ? 'card' : 'cards'}`;
        const newState = appendHumanLog(gameState, rawNext, 'draw', cardsLabel, drawnCards, hadLegalPlays);
        applyStateWithAnimation(newState);
        setComboQueue([]);
        setShowShapePicker(false);
    }, [gameState, isProcessing, isAnimating, applyStateWithAnimation, appendHumanLog]);

    useEffect(() => {
        const saved = getSavedRoomCode();
        if (saved && /^\d{4}$/.test(saved)) {
            setIsOnline(true);
            connectToRoom(saved);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        if (!isOnline || connectionStatus !== 'closed' || !roomCode) return;
        const id = window.setTimeout(() => connectToRoom(roomCode), 2500);
        return () => window.clearTimeout(id);
    }, [isOnline, connectionStatus, roomCode, connectToRoom]);

    // ==================== AI TURN LOGIC ====================
    const aiTurnInProgress = useRef(false);

    useEffect(() => {
        if (!isOnline || !gameState || gameState.phase !== 'playing' || gameState.currentPlayerIndex !== 0 || isAnimating) {
            setShowOnlineHint(false);
            return;
        }
        setShowOnlineHint(false);
        const id = window.setTimeout(() => setShowOnlineHint(true), 30000);
        return () => window.clearTimeout(id);
    }, [isOnline, gameState?.phase, gameState?.currentPlayerIndex, gameState?.moveSeq, isAnimating]);

    useEffect(() => {
        if (!isOnline || !gameState || gameState.phase !== 'playing' || !gameState.turnDurationMs) {
            setTurnSecondsLeft(null);
            return;
        }
        const localDeadline = Date.now() + gameState.turnDurationMs;
        const update = () => {
            const left = Math.max(0, Math.ceil((localDeadline - Date.now()) / 1000));
            setTurnSecondsLeft(left);
        };
        update();
        const id = window.setInterval(update, 500);
        return () => window.clearInterval(id);
    }, [isOnline, gameState?.moveSeq, gameState?.turnDurationMs, gameState?.phase]);

    useEffect(() => {
        if (isOnline || !gameState || gameState.phase !== 'playing' || isAnimating) return;

        if (gameState.currentPlayerIndex === 0) {
            aiTurnInProgress.current = false;
            setIsProcessing(false);
            return;
        }

        if (aiTurnInProgress.current) return;
        aiTurnInProgress.current = true;
        setIsProcessing(true);

        const timer = setTimeout(() => {
            const newState = executeAITurn(gameState);
            applyStateWithAnimation(newState);
            aiTurnInProgress.current = false;
            setIsProcessing(false);
        }, 800 + Math.random() * 400);

        return () => {
            clearTimeout(timer);
            aiTurnInProgress.current = false;
        };
    }, [isOnline, gameState, isAnimating, applyStateWithAnimation]);

    // ==================== GAME OVER HANDLER ====================
    useEffect(() => {
        if (gameState?.phase === 'playing' && gameState.currentPlayerIndex === 0 && !isAnimating) {
            whotSound.playTurnChime();
        }
    }, [gameState?.phase, gameState?.currentPlayerIndex, isAnimating]);

    useEffect(() => {
        if (gameState?.phase === 'game-over' && gameState.winner && !hasHandledEnd.current) {
            hasHandledEnd.current = true;
            whotSound.playWinFanfare();
            const winnerId = gameState.winner.id;
            setLastWinnerIndex(winnerId);
            if (!isOnline) {
                setSessionScores(prev => ({
                    ...prev,
                    [winnerId]: (prev[winnerId] || 0) + 1,
                }));
            } else {
                const count = gameState.players.length;
                const bucket: '2p' | '3p' | '4p' = count === 2 ? '2p' : count === 3 ? '3p' : '4p';
                const winnerName = gameState.winner.name;
                setMpScores(prev => ({
                    ...prev,
                    [bucket]: {
                        ...prev[bucket],
                        [winnerName]: (prev[bucket][winnerName] || 0) + 1,
                    },
                }));
            }
        }
    }, [gameState?.phase, gameState?.winner, isOnline]);

    const resetGame = () => {
        setGameState(null);
        setComboQueue([]);
        setShowShapePicker(false);
        setAnimatedTopCard(null);
        setSessionScores({});
        setLastWinnerIndex(null);
        setIsProcessing(false);
        setIsAnimating(false);
        setFlyingEvents([]);
        setPendingState(null);
    };

    const exportAILog = useCallback((format: 'json' | 'txt') => {
        if (!gameState) return;
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        let content = '';
        let mimeType = 'text/plain';

        if (format === 'json') {
            content = JSON.stringify({
                seed: gameState.seed,
                winner: gameState.winner?.name || null,
                players: gameState.players.map(p => ({ name: p.name, remainingCards: p.hand.length })),
                aiLogs: gameState.aiLogs,
            }, null, 2);
            mimeType = 'application/json';
        } else {
            const lines: string[] = [
                `WHOT AI DECISION LOG (${new Date().toLocaleString()})`,
                `Seed: ${gameState.seed}`,
                `Winner: ${gameState.winner?.name || 'N/A'}`,
                '='.repeat(60),
                '',
            ];
            for (const entry of gameState.aiLogs) {
                lines.push(`[Turn #${entry.turn}] ${entry.playerName} (${entry.action})`);
                lines.push(`  Table: ${entry.tableTopCard}${entry.calledShape ? ` (called: ${entry.calledShape})` : ''}${entry.pendingPicks > 0 ? ` | Pending Picks: ${entry.pendingPicks}` : ''}`);
                if (entry.opponents.length > 0) {
                    lines.push(`  Opponents: ${entry.opponents.map(o => `${o.name}(${o.cardCount})`).join(', ')}`);
                }
                if (entry.hand.length > 0) {
                    lines.push(`  Hand (${entry.hand.length}): ${entry.hand.join(', ')}`);
                }
                lines.push(`  Chosen: ${entry.cardsLabel}  [Reason: ${entry.reason}${entry.score !== undefined ? ` | Score: ${entry.score}` : ''}]`);
                if (entry.drawnCards && entry.drawnCards.length > 0) {
                    lines.push(`  Drawn: ${entry.drawnCards.join(', ')}`);
                }
                if (entry.selectionInfo) {
                    const s = entry.selectionInfo;
                    lines.push(`  Selection: best=${s.bestScore}, window=${s.windowCount}, random=${s.wasRandom}, hitCap=${s.hitComboCap}`);
                }
                if (entry.candidates.length > 0) {
                    lines.push(`  Top Candidates:`);
                    for (const cand of entry.candidates) {
                        const comp = cand.components
                            ? ` [shed:${cand.components.shedding} spec:${cand.components.special} chk:${cand.components.checkmate} ins:${cand.components.insurance} shp:${cand.components.shape}]`
                            : '';
                        lines.push(`    - ${cand.combo} => ${cand.score} (${cand.breakdown})${comp}`);
                    }
                }
                lines.push('');
            }
            content = lines.join('\n');
        }

        const blob = new Blob([content], { type: mimeType });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `whot-ai-log-${timestamp}.${format}`;
        a.click();
        URL.revokeObjectURL(url);
    }, [gameState]);

    const totalDeckSize = (49 + houseRules.whotCount) * houseRules.deckCount;
    const maxStartingCards = playerCount === 2
        ? Math.floor((totalDeckSize / 3) / 2)
        : playerCount === 4 && houseRules.deckCount === 1
            ? 7
            : Math.floor((totalDeckSize / 2) / playerCount);
    const clampedStartingCards = Math.max(3, Math.min(maxStartingCards, startingCards));

    // ==================== SETUP SCREEN ====================
    if (phase === 'setup' || !gameState) {
        return (
            <LobbyScreen
                playerCount={playerCount}
                setPlayerCount={setPlayerCount}
                aiDifficulty={aiDifficulty}
                setAiDifficulty={setAiDifficulty}
                startingCards={clampedStartingCards}
                setStartingCards={setStartingCards}
                maxStartingCards={maxStartingCards}
                playerName={playerName}
                setPlayerName={setPlayerName}
                houseRules={houseRules}
                setHouseRules={setHouseRules}
                showHouseRules={showHouseRules}
                setShowHouseRules={setShowHouseRules}
                onStartGame={startGame}
                isOnline={isOnline}
                setIsOnline={setIsOnline}
                roomCode={roomCode}
                setRoomCode={setRoomCode}
                roomPlayers={roomPlayers}
                isHost={Boolean(mpClientRef.current && hostId === mpClientRef.current.playerId)}
                connectionStatus={connectionStatus}
                onCreateRoom={handleCreateRoom}
                onJoinRoom={handleJoinRoom}
                onLeaveRoom={handleLeaveRoom}
            />
        );
    }

    // ==================== GAME SCREEN ====================
    const topCard = gameState.discardPile[gameState.discardPile.length - 1];
    const humanPlayer = gameState.players[0];
    const isHumanTurn = gameState.currentPlayerIndex === 0 && phase === 'playing';
    const playableCards = isHumanTurn && !isAnimating
        ? getNextPlayableInCombo(
            humanPlayer.hand,
            comboQueue,
            topCard,
            gameState.calledShape,
            gameState.pendingPicks,
            gameState.pendingPickType,
            gameState.players.length,
            gameState.houseRules
        )
        : [];
    const isWinningCombo = comboQueue.length > 0 && comboQueue.length === humanPlayer.hand.length;
    const comboCheckupAllowed = !isWinningCombo || canCheckupWithCard(comboQueue[comboQueue.length - 1], gameState.houseRules);
    const comboReady = isComboReadyToPlay(comboQueue, gameState.pendingPicks, gameState.pendingPickType) && comboCheckupAllowed;
    const fivesNeeded = gameState.pendingPickType === 'PICK_THREE' ? Math.ceil(gameState.pendingPicks / 3) : 0;
    const aiPlayers = gameState.players.slice(1);
    const humanLastCard = humanPlayer.hand.length === 1;
    const scoreBucket: '2p' | '3p' | '4p' = gameState.players.length === 2 ? '2p' : gameState.players.length === 3 ? '3p' : '4p';
    const getPlayerWins = (player: { id: number; name: string }) =>
        isOnline ? (mpScores[scoreBucket][player.name] || 0) : 0;
    const humanWins = getPlayerWins(humanPlayer);
    const showPlayableHints = isOnline
        ? showOnlineHint
        : (aiDifficulty === 'easy' || aiDifficulty === 'medium');

    const getSeatClass = (aiIndex: number, totalAi: number): string => {
        if (totalAi === 1) return 'whot-seat--top';
        if (totalAi === 2) return aiIndex === 0 ? 'whot-seat--top-left' : 'whot-seat--top-right';
        if (aiIndex === 0) return 'whot-seat--left';
        if (aiIndex === 1) return 'whot-seat--top';
        return 'whot-seat--right';
    };

    const handCards = humanPlayer.hand;
    const handOverlap = handCards.length <= 5 ? -6 : handCards.length === 6 ? -12 : -20;
    const splitHandRows = handCards.length >= 7
        ? [
            handCards.slice(0, Math.ceil(handCards.length / 2)),
            handCards.slice(Math.ceil(handCards.length / 2)),
        ]
        : [handCards];

    return (
        <div
            className={`whot-container ${screenShake === 'light' ? 'whot-shake--light' : screenShake === 'heavy' ? 'whot-shake--heavy' : ''}`}
            ref={tableRef}
            style={{ position: 'relative' }}
        >
            {/* Exit to Lobby & Sound Toggle buttons */}
            <button
                type="button"
                onClick={handleExitToLobby}
                className="whot-exit-btn"
                title="Back to Lobby"
            >
                ← Lobby
            </button>
            <button
                type="button"
                onClick={() => setIsMuted(whotSound.toggleMute())}
                className="whot-exit-btn"
                style={{ left: 'auto', right: 10 }}
                title={isMuted ? 'Unmute sounds' : 'Mute sounds'}
            >
                {isMuted ? '🔇' : '🔊'}
            </button>

            {/* Flying card animations - moved here to fly OVER the whole table */}
            <AnimatePresence>
                {flyingEvents.map((event, i) => (
                    <FlyingCard
                        key={`fly-${i}-${event.card?.id || 'reshuffle'}`}
                        event={event}
                        playerRefs={playerRefs}
                        deckRef={deckRef}
                        discardRef={discardRef}
                        tableRef={tableRef}
                        onComplete={() => { }}
                    />
                ))}
            </AnimatePresence>

            {/* Shape selector modal */}
            <AnimatePresence>
                {(phase === 'choosing-shape' || (showShapePicker && phase === 'playing')) && (
                    <ShapeSelector onSelect={handleShapeSelect} onCancel={handleClearCombo} />
                )}
            </AnimatePresence>

            {/* ===== FULL FELT TABLE ===== */}
            <div className="whot-table">
                {/* Clockwise AI Seats (grid on mobile, table edges on desktop) */}
                <div className="whot-opponents-grid">
                    {aiPlayers.map((player, idx) => (
                        <AIPlayerSeat
                            key={player.id}
                            player={player}
                            wins={getPlayerWins(player)}
                            isActive={gameState.currentPlayerIndex === player.id}
                            seatClass={getSeatClass(idx, aiPlayers.length)}
                            refCallback={(el) => { playerRefs.current[idx + 1] = el; }}
                        />
                    ))}
                </div>

                {/* Status Message (dedicated row so it never overlaps cards) */}
                <div className="whot-message-area">
                    <AnimatePresence mode="popLayout">
                        <motion.div
                            key={gameState.message}
                            initial={{ opacity: 0, y: 6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -6 }}
                            className={`whot-message ${gameState.phase === 'game-over' && gameState.winner?.isHuman ? 'whot-message--win' : ''}`}
                        >
                            {gameState.message}
                        </motion.div>
                    </AnimatePresence>
                </div>

                {/* Center area: Deck + Discard */}
                <div className="whot-center">
                    {/* Draw Deck */}
                    <div
                        ref={deckRef}
                        className={`whot-deck ${isDeckShuffling ? 'whot-deck--shuffling' : ''}`}
                        onClick={isHumanTurn && !isAnimating ? handleDrawCard : undefined}
                    >
                        <div className="whot-deck__card" style={{ backgroundImage: "url('/assets/games/whot/card_back.png')" }} />
                        <div className="whot-deck__card whot-deck__card--stack1" style={{ backgroundImage: "url('/assets/games/whot/card_back.png')" }} />
                        <div className="whot-deck__card whot-deck__card--stack2" style={{ backgroundImage: "url('/assets/games/whot/card_back.png')" }} />
                        <span className="whot-deck__count">{isDeckShuffling ? '...' : gameState.deck.length}</span>
                    </div>

                    {/* Discard Pile */}
                    <div ref={discardRef} className="whot-discard-pile">
                        {gameState.discardPile.length > 2 && (
                            <div className="whot-discard-pile__under whot-discard-pile__under--2" />
                        )}
                        {gameState.discardPile.length > 1 && (
                            <div className="whot-discard-pile__under whot-discard-pile__under--1" />
                        )}
                        <Card card={animatedTopCard || topCard} />
                        {gameState.pendingPicks > 0 && (
                            <motion.div
                                animate={{ scale: [1, 1.08, 1] }}
                                transition={{ repeat: Infinity, duration: 0.9 }}
                                className="whot-pending-badge"
                            >
                                PICK {gameState.pendingPicks}!
                            </motion.div>
                        )}
                        <AnimatePresence>
                            {comboStepCount >= 2 && (
                                <motion.div
                                    key={`combo-step-${comboStepCount}`}
                                    initial={{ scale: 0.4, opacity: 0, y: 10 }}
                                    animate={{ scale: 1.15, opacity: 1, y: 0 }}
                                    exit={{ scale: 0.8, opacity: 0 }}
                                    transition={{ type: 'spring', stiffness: 500, damping: 20 }}
                                    className="whot-combo-counter"
                                >
                                    {comboStepCount}x!
                                </motion.div>
                            )}
                        </AnimatePresence>
                        <AnimatePresence>
                            {comboCallout && (
                                <motion.div
                                    key={comboCallout.text}
                                    initial={{ scale: 0.4, opacity: 0, y: 16 }}
                                    animate={{ scale: 1, opacity: 1, y: -12 }}
                                    exit={{ scale: 1.15, opacity: 0, y: -36 }}
                                    transition={{ type: 'spring', stiffness: 360, damping: 18 }}
                                    className={`whot-combo-callout whot-combo-callout--${comboCallout.tier}`}
                                >
                                    {comboCallout.text}
                                </motion.div>
                            )}
                        </AnimatePresence>
                        {gameState.calledShape && (
                            <div className="whot-discard-pile__shape">
                                {SHAPE_SYMBOLS[gameState.calledShape]} {gameState.calledShape}
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* ===== HUMAN HAND ===== */}
            <div className="whot-human-area" ref={(el) => { playerRefs.current[0] = el; }}>
                {/* Player indicator */}
                <div className="whot-human-area__header">
                    <div className={`whot-human-indicator ${isHumanTurn ? 'whot-human-indicator--active' : ''}`}>
                        {humanPlayer.name} ({humanPlayer.hand.length}){humanWins > 0 ? ` • ★${humanWins}` : ''}
                    </div>
                    {isOnline && turnSecondsLeft !== null && (
                        <span className={`whot-turn-timer ${turnSecondsLeft <= 10 ? 'whot-turn-timer--urgent' : ''}`}>
                            {turnSecondsLeft}s
                        </span>
                    )}
                    {humanLastCard && (
                        <motion.div
                            animate={{ scale: [1, 1.15, 1] }}
                            transition={{ repeat: Infinity, duration: 0.8 }}
                            className="whot-checkup whot-checkup--you"
                        >
                            LAST CARD!
                        </motion.div>
                    )}
                </div>

                {/* Action buttons - always visible above the hand */}
                <div className="whot-actions">
                    {isOnline && humanPlayer.isAI ? (
                        <button
                            onClick={() => mpClientRef.current?.takeOver()}
                            className="whot-actions__btn whot-actions__btn--play"
                        >
                            Take Back Control
                        </button>
                    ) : isHumanTurn && !isAnimating ? (
                        comboQueue.length > 0 ? (
                            <>
                                <button
                                    onClick={handlePlayQueuedCombo}
                                    disabled={!comboReady}
                                    className={`whot-actions__btn whot-actions__btn--play ${!comboReady ? 'whot-actions__btn--disabled' : ''}`}
                                >
                                    {comboQueue.length === 1
                                        ? 'Play Card'
                                        : `Drop Combo (${comboQueue.length})`}
                                </button>
                                <button
                                    onClick={handleClearCombo}
                                    className="whot-actions__btn whot-actions__btn--clear"
                                >
                                    Clear
                                </button>
                            </>
                        ) : gameState.pendingPicks > 0 ? (
                            <button onClick={handleDrawCard} className="whot-actions__btn whot-actions__btn--danger">
                                Pick {gameState.pendingPicks} Cards
                            </button>
                        ) : (
                            <button onClick={handleDrawCard} className="whot-actions__btn whot-actions__btn--draw">
                                Draw Card
                            </button>
                        )
                    ) : (
                        <div className="whot-actions__spacer" />
                    )}
                </div>

                {/* Dedicated Combo Staging Row - compact, zero overlap */}
                <AnimatePresence>
                    {comboQueue.length > 0 && (
                        <motion.div
                            initial={{ opacity: 0, scale: 0.96 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.96 }}
                            transition={{ duration: 0.18 }}
                            className="whot-combo-staging"
                        >
                            <span className="whot-combo-staging__label">
                                Combo ({comboQueue.length})
                            </span>
                            <div className="whot-combo-staging__cards">
                                {comboQueue.map((card, comboIndex) => (
                                    <motion.div
                                        key={`staged-${card.id}`}
                                        initial={{ opacity: 0, scale: 0.9 }}
                                        animate={{ opacity: 1, scale: 1 }}
                                        exit={{ opacity: 0, scale: 0.9 }}
                                        transition={{ duration: 0.15 }}
                                        className="whot-combo-staging__slot"
                                    >
                                        <Card
                                            card={card}
                                            isPlayable={true}
                                            isSelected={true}
                                            comboOrder={comboIndex + 1}
                                            onClick={() => handleToggleComboCard(card)}
                                            small={true}
                                            index={comboIndex}
                                        />
                                    </motion.div>
                                ))}
                            </div>
                        </motion.div>
                    )}
                </AnimatePresence>

                {/* Card hand - max 2 individually swipeable rows on mobile */}
                <div className={`whot-human-hand ${handCards.length >= 7 ? 'whot-human-hand--two-rows' : ''}`}>
                    {splitHandRows.map((rowCards, rowIdx) => (
                        <div key={rowIdx} className="whot-human-hand__row">
                            <div className="whot-human-hand__inner">
                                <AnimatePresence>
                                    {rowCards.map((card, index) => {
                                        const isStaged = comboQueue.some(q => q.id === card.id);
                                        return (
                                            <motion.div
                                                key={card.id}
                                                initial={{ opacity: 0, y: 60, scale: 0.5 }}
                                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                                exit={{ opacity: 0, scale: 0.3, y: -80 }}
                                                transition={{ duration: 0.3, delay: index * 0.02 }}
                                                className="whot-human-hand__slot"
                                                style={{
                                                    zIndex: index,
                                                    marginLeft: index === 0 ? 0 : handOverlap,
                                                    visibility: isStaged ? 'hidden' : 'visible',
                                                    pointerEvents: isStaged ? 'none' : 'auto',
                                                }}
                                            >
                                                <Card
                                                    card={card}
                                                    isPlayable={playableCards.some(c => c.id === card.id)}
                                                    showHint={showPlayableHints}
                                                    isSelected={false}
                                                    onClick={() => handleToggleComboCard(card)}
                                                    index={index}
                                                />
                                            </motion.div>
                                        );
                                    })}
                                </AnimatePresence>
                            </div>
                        </div>
                    ))}
                </div>

            </div>

            {/* ===== GAME OVER OVERLAY ===== */}
            <AnimatePresence>
                {phase === 'game-over' && gameState.winner && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="whot-gameover-overlay"
                    >
                        <motion.div
                            initial={{ scale: 0.5, rotate: -10 }}
                            animate={{ scale: 1, rotate: 0 }}
                            className="whot-gameover-card"
                        >
                            <div className="whot-gameover-card__icon">
                                {gameState.winner.isHuman ? 'WINNER' : 'GAME OVER'}
                            </div>
                            <h3 className={`whot-gameover-card__title ${gameState.winner.isHuman ? 'whot-gameover-card__title--win' : 'whot-gameover-card__title--lose'}`}>
                                {gameState.winner.isHuman ? 'YOU WIN!' : `${gameState.winner.name} Wins`}
                            </h3>
                            <p className="whot-gameover-card__subtitle">
                                {isOnline
                                    ? gameState.players.map(p => `${p.name}: ${getPlayerWins(p)}`).join(' • ')
                                    : gameState.lastAction}
                            </p>
                            <div className="whot-gameover-card__actions">
                                {(!isOnline || (mpClientRef.current && hostId === mpClientRef.current.playerId)) ? (
                                    <button onClick={startGame} className="whot-gameover-card__btn whot-gameover-card__btn--play">
                                        Play Again
                                    </button>
                                ) : (
                                    <button disabled className="whot-gameover-card__btn whot-gameover-card__btn--settings" style={{ opacity: 0.65 }}>
                                        Waiting for host...
                                    </button>
                                )}
                                <button onClick={() => exportAILog('txt')} className="whot-gameover-card__btn whot-gameover-card__btn--log">
                                    Export .TXT
                                </button>
                                <button onClick={() => exportAILog('json')} className="whot-gameover-card__btn whot-gameover-card__btn--log">
                                    Export .JSON
                                </button>
                                <button onClick={resetGame} className="whot-gameover-card__btn whot-gameover-card__btn--settings">
                                    Lobby
                                </button>
                            </div>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
};

export default WhotGame;
