import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { HouseRules, AIDifficulty } from '../services/whotTypes';
import { RoomPlayerInfo } from '../services/whotMultiplayer';

interface LobbyScreenProps {
    playerCount: number;
    setPlayerCount: (count: number) => void;
    aiDifficulty: AIDifficulty;
    setAiDifficulty: (diff: AIDifficulty) => void;
    startingCards: number;
    setStartingCards: (cards: number) => void;
    maxStartingCards: number;
    playerName: string;
    setPlayerName: (name: string) => void;
    houseRules: HouseRules;
    setHouseRules: React.Dispatch<React.SetStateAction<HouseRules>>;
    showHouseRules: boolean;
    setShowHouseRules: React.Dispatch<React.SetStateAction<boolean>>;
    onStartGame: () => void;
    isOnline: boolean;
    setIsOnline: (online: boolean) => void;
    roomCode: string;
    setRoomCode: (code: string) => void;
    roomPlayers: RoomPlayerInfo[];
    isHost: boolean;
    connectionStatus: 'idle' | 'connecting' | 'connected' | 'closed' | 'error';
    onCreateRoom: () => void;
    onJoinRoom: (code: string) => void;
    onLeaveRoom: () => void;
}

export const LobbyScreen: React.FC<LobbyScreenProps> = ({
    playerCount,
    setPlayerCount,
    aiDifficulty,
    setAiDifficulty,
    startingCards,
    setStartingCards,
    maxStartingCards,
    playerName,
    setPlayerName,
    houseRules,
    setHouseRules,
    showHouseRules,
    setShowHouseRules,
    onStartGame,
    isOnline,
    setIsOnline,
    roomCode,
    setRoomCode,
    roomPlayers,
    isHost,
    connectionStatus,
    onCreateRoom,
    onJoinRoom,
    onLeaveRoom,
}) => {
    return (
        <div className="whot-lobby">
            <div className="whot-lobby__table">
                {/* Left / Top: Masthead & Physical Deck */}
                <div className="whot-lobby__hero">
                    <div className="whot-lobby__cards" aria-hidden="true">
                        <img src="/assets/games/whot/card_back.png" alt="" className="whot-lobby__card whot-lobby__card--back" />
                        <img src="/assets/games/whot/whot_20.png" alt="" className="whot-lobby__card whot-lobby__card--front" />
                    </div>
                    <div className="whot-lobby__masthead">
                        <h1 className="whot-lobby__title">WHOT</h1>
                        <div className="whot-lobby__symbols" aria-hidden="true">● ▲ ✚ ■ ★</div>
                    </div>
                </div>

                {/* Right / Middle: Cream Table Slip */}
                <div className="whot-lobby__slip">
                    <div className="whot-lobby__slip-header">
                        <span>TABLE SLIP</span>
                        <span>{houseRules.deckCount === 2 ? '108 CARDS' : '54 CARDS'}</span>
                    </div>

                    <div className="whot-lobby__pills whot-lobby__pills--2">
                        <button
                            type="button"
                            onClick={() => { setIsOnline(false); onLeaveRoom(); }}
                            className={`whot-lobby__pill ${!isOnline ? 'whot-lobby__pill--active' : ''}`}
                        >
                            Solo
                        </button>
                        <button
                            type="button"
                            onClick={() => setIsOnline(true)}
                            className={`whot-lobby__pill ${isOnline ? 'whot-lobby__pill--active' : ''}`}
                        >
                            Online
                        </button>
                    </div>

                    {isOnline && (
                        connectionStatus === 'connected' ? (
                            <div className="whot-lobby__room-box">
                                <div className="whot-lobby__room-top">
                                    <span className="whot-lobby__label">ROOM CODE: <strong style={{ color: '#6b0f1a', fontSize: 16 }}>{roomCode}</strong></span>
                                    <button type="button" onClick={onLeaveRoom} className="whot-lobby__leave-btn">Leave</button>
                                </div>
                                <div className="whot-lobby__room-players">
                                    {roomPlayers.map((p, idx) => (
                                        <span key={p.id} className="whot-lobby__room-chip">
                                            {p.name}{idx === 0 ? ' (Host)' : ''}
                                        </span>
                                    ))}
                                </div>
                            </div>
                        ) : (
                            <div className="whot-lobby__field">
                                <label className="whot-lobby__label">4-DIGIT ROOM CODE</label>
                                <div className="whot-lobby__room-join">
                                    <input
                                        type="text"
                                        inputMode="numeric"
                                        maxLength={4}
                                        value={roomCode}
                                        onChange={e => setRoomCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
                                        placeholder="4821"
                                        className="whot-lobby__input"
                                    />
                                    <button
                                        type="button"
                                        disabled={roomCode.length !== 4 || connectionStatus === 'connecting'}
                                        onClick={() => onJoinRoom(roomCode)}
                                        className="whot-lobby__pill whot-lobby__pill--active"
                                    >
                                        {connectionStatus === 'connecting' ? '...' : 'Join'}
                                    </button>
                                    <button
                                        type="button"
                                        disabled={connectionStatus === 'connecting'}
                                        onClick={onCreateRoom}
                                        className="whot-lobby__pill"
                                    >
                                        Create
                                    </button>
                                </div>
                                {connectionStatus === 'error' && (
                                    <span style={{ fontSize: 11, color: '#991b1b', fontWeight: 700 }}>
                                        Could not connect to room server.
                                    </span>
                                )}
                            </div>
                        )
                    )}

                    {!isOnline && (
                        <div className="whot-lobby__field">
                        <label className="whot-lobby__label">PLAYERS</label>
                        <div className="whot-lobby__pills">
                            {[2, 3, 4].map(count => (
                                <button
                                    key={count}
                                    type="button"
                                    onClick={() => {
                                        setPlayerCount(count);
                                        setStartingCards(count === 2 ? 7 : 5);
                                    }}
                                    className={`whot-lobby__pill ${playerCount === count ? 'whot-lobby__pill--active' : ''}`}
                                >
                                    {count}P
                                </button>
                            ))}
                        </div>
                    </div>
                    )}

                    {(!isOnline || (connectionStatus === 'connected' && isHost)) && (
                        <div className="whot-lobby__field">
                            <div className="whot-lobby__stepper-row">
                                <label className="whot-lobby__label">STARTING CARDS</label>
                                <div className="whot-lobby__stepper">
                                    <button
                                        type="button"
                                        onClick={() => setStartingCards(Math.max(3, startingCards - 1))}
                                        disabled={startingCards <= 3}
                                        className="whot-lobby__step-btn"
                                    >
                                        −
                                    </button>
                                    <span className="whot-lobby__step-val">{startingCards}</span>
                                    <button
                                        type="button"
                                        onClick={() => setStartingCards(Math.min(maxStartingCards, startingCards + 1))}
                                        disabled={startingCards >= maxStartingCards}
                                        className="whot-lobby__step-btn"
                                    >
                                        +
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}

                    <div className="whot-lobby__field">
                        <label className="whot-lobby__label" htmlFor="whot-player-name">YOUR NAME</label>
                        <input
                            id="whot-player-name"
                            type="text"
                            maxLength={14}
                            value={playerName}
                            onChange={e => setPlayerName(e.target.value)}
                            placeholder="Enter your name"
                            className="whot-lobby__input"
                        />
                    </div>

                    {(!isOnline || (connectionStatus === 'connected' && isHost)) && (
                        <button
                            type="button"
                            onClick={() => setShowHouseRules(true)}
                            className="whot-lobby__rules-btn"
                        >
                            <span>HOUSE RULES</span>
                            <span className="whot-lobby__rules-badge">
                                {[
                                    houseRules.defendPickTwo ? 'Defend 2' : null,
                                    !houseRules.allowCheckupWith1Or8 ? 'No 1/8 Win' : null,
                                    !houseRules.allowCheckupWith20 ? 'No 20 Win' : null,
                                    houseRules.whotCount !== 5 ? `${houseRules.whotCount}×20` : null,
                                    houseRules.deckCount === 2 ? '2 Decks' : null,
                                ].filter(Boolean).join(' · ') || 'Standard'}
                            </span>
                        </button>
                    )}
                </div>

                {/* Bottom (Thumb Zone): Deal Cards */}
                <motion.button
                    whileTap={{ scale: 0.97 }}
                    onClick={onStartGame}
                    disabled={isOnline && (!isHost || roomPlayers.length < 2 || connectionStatus !== 'connected')}
                    className="whot-lobby__deal"
                >
                    {isOnline
                        ? connectionStatus !== 'connected'
                            ? 'JOIN OR CREATE ROOM'
                            : !isHost
                                ? 'WAITING FOR HOST...'
                                : roomPlayers.length < 2
                                    ? 'WAITING FOR PLAYERS'
                                    : 'DEAL CARDS'
                        : 'DEAL CARDS'}
                </motion.button>
            </div>

            {/* House Rules Bottom Sheet */}
            <AnimatePresence>
                {showHouseRules && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="whot-sheet-backdrop"
                        onClick={() => setShowHouseRules(false)}
                    >
                        <motion.div
                            initial={{ y: '100%' }}
                            animate={{ y: 0 }}
                            exit={{ y: '100%' }}
                            transition={{ type: 'spring', damping: 28, stiffness: 300 }}
                            className="whot-sheet"
                            onClick={e => e.stopPropagation()}
                        >
                            <div className="whot-sheet__header">
                                <span>HOUSE RULES</span>
                                <button
                                    type="button"
                                    onClick={() => setShowHouseRules(false)}
                                    className="whot-sheet__done"
                                >
                                    DONE
                                </button>
                            </div>

                            <div className="whot-sheet__body">
                                <label className="whot-sheet__row">
                                    <span>Defend Pick 2 with a 2</span>
                                    <input
                                        type="checkbox"
                                        checked={houseRules.defendPickTwo}
                                        onChange={e => setHouseRules(r => ({ ...r, defendPickTwo: e.target.checked }))}
                                    />
                                </label>

                                <label className="whot-sheet__row">
                                    <span>Check-up with 1 or 8</span>
                                    <input
                                        type="checkbox"
                                        checked={houseRules.allowCheckupWith1Or8}
                                        onChange={e => setHouseRules(r => ({ ...r, allowCheckupWith1Or8: e.target.checked }))}
                                    />
                                </label>

                                <label className="whot-sheet__row">
                                    <span>Check-up with 20 (Whot)</span>
                                    <input
                                        type="checkbox"
                                        checked={houseRules.allowCheckupWith20}
                                        onChange={e => setHouseRules(r => ({ ...r, allowCheckupWith20: e.target.checked }))}
                                    />
                                </label>

                                <div className="whot-sheet__group">
                                    <span className="whot-lobby__label">WHOT (20) CARDS PER DECK</span>
                                    <div className="whot-lobby__pills">
                                        {[0, 2, 5].map(n => (
                                            <button
                                                key={n}
                                                type="button"
                                                onClick={() => setHouseRules(r => ({ ...r, whotCount: n }))}
                                                className={`whot-lobby__pill ${houseRules.whotCount === n ? 'whot-lobby__pill--active' : ''}`}
                                            >
                                                {n}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                <div className="whot-sheet__group">
                                    <span className="whot-lobby__label">DECKS</span>
                                    <div className="whot-lobby__pills whot-lobby__pills--2">
                                        {([1, 2] as const).map(d => (
                                            <button
                                                key={d}
                                                type="button"
                                                onClick={() => setHouseRules(r => ({ ...r, deckCount: d }))}
                                                className={`whot-lobby__pill ${houseRules.deckCount === d ? 'whot-lobby__pill--active' : ''}`}
                                            >
                                                {d} {d === 1 ? 'Deck' : 'Decks'}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                {!isOnline && (
                                    <div className="whot-sheet__group">
                                        <span className="whot-lobby__label">AI DIFFICULTY</span>
                                        <div className="whot-lobby__pills whot-lobby__pills--4">
                                            {(['easy', 'medium', 'hard', 'extreme'] as const).map(diff => (
                                                <button
                                                    key={diff}
                                                    type="button"
                                                    onClick={() => setAiDifficulty(diff)}
                                                    className={`whot-lobby__pill ${aiDifficulty === diff ? 'whot-lobby__pill--active' : ''}`}
                                                >
                                                    {diff.charAt(0).toUpperCase() + diff.slice(1)}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
};
