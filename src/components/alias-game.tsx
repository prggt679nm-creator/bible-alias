import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  Check,
  ChevronLeft,
  Plus,
  Search,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import { WORDS, isPlayable, libraryUrl, type WordCard } from "@/data/words";

type DeckId = "glossary" | "insight" | "hard";
type LexiconId = DeckId;
type Phase = "setup" | "lexicon" | "ready" | "play" | "common" | "review" | "win";
type Mark = "guess" | "skip" | "taboo";
type PlayMode = "teams" | "circle";
type Team = { id: string; name: string; score: number };
type Played = { card: WordCard; mark: Mark; ownerId: string };

const TIMES = [30, 45, 60, 90] as const;
const GOALS = [15, 25, 40] as const;

const TEAM_NAMES = [
  "Садукеи",
  "Фарисеи",
  "Левиты",
  "Назореи",
  "Пророки",
  "Апостолы",
  "Книжники",
  "Мытари",
  "Галилеяне",
  "Иудеи",
  "Самаряне",
  "Ефесяне",
  "Коринфяне",
  "Римляне",
  "Филистимляне",
  "Ниневитяне",
  "Вавилоняне",
  "Пастухи",
] as const;

const PLAYER_NAMES = [
  "Пётр",
  "Павел",
  "Мария",
  "Фома",
  "Иоанн",
  "Марфа",
  "Лука",
  "Тимофей",
  "Лидия",
  "Варнава",
  "Сила",
  "Стефан",
  "Андрей",
  "Руфь",
  "Есфирь",
  "Даниил",
] as const;

function freshSides(pool: readonly string[], count: number): Team[] {
  return Array.from({ length: count }, (_, index) => ({
    id: pool[index],
    name: pool[index],
    score: 0,
  }));
}

function nextName(used: string[], pool: readonly string[]) {
  return pool.find((name) => !used.includes(name)) ?? pool[used.length % pool.length];
}

function shuffle<T>(list: T[]): T[] {
  const next = [...list];
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [next[i], next[j]] = [next[j], next[i]];
  }
  return next;
}

function beep(freq: number, ms: number) {
  const ctx = new AudioContext();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = freq;
  osc.type = "sine";
  gain.gain.setValueAtTime(0.0001, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + ms / 1000);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start();
  osc.stop(ctx.currentTime + ms / 1000);
  osc.onended = () => void ctx.close();
}

/** Distinct end-of-turn ring (longer, two tones). */
function ring() {
  const ctx = new AudioContext();
  const now = ctx.currentTime;
  const make = (freq: number, start: number, dur: number) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = freq;
    osc.type = "sine";
    gain.gain.setValueAtTime(0.0001, now + start);
    gain.gain.exponentialRampToValueAtTime(0.12, now + start + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + start);
    osc.stop(now + start + dur);
  };
  make(660, 0, 0.22);
  make(880, 0.18, 0.35);
  make(660, 0.45, 0.25);
  setTimeout(() => void ctx.close(), 900);
}

export function AliasGame() {
  const counts = useMemo(() => {
    const playable = WORDS.filter(isPlayable);
    return {
      glossary: playable.filter((word) => word.level !== "hard" && word.source === "glossary").length,
      insight: playable.filter((word) => word.level !== "hard" && word.source === "insight").length,
      hard: playable.filter((word) => word.level === "hard").length,
    };
  }, []);

  const [decks, setDecks] = useState<DeckId[]>(["glossary", "insight"]);
  const [decksReady, setDecksReady] = useState(false);
  const [seconds, setSeconds] = useState<(typeof TIMES)[number]>(60);
  const [goal, setGoal] = useState<(typeof GOALS)[number]>(25);
  const [sound, setSound] = useState(true);
  const [mode, setMode] = useState<PlayMode>("teams");
  const [teams, setTeams] = useState<Team[]>(() => freshSides(TEAM_NAMES, 2));
  const [players, setPlayers] = useState<Team[]>(() => freshSides(PLAYER_NAMES, 4));
  const [turn, setTurn] = useState(0);
  const [phase, setPhase] = useState<Phase>("setup");
  const [card, setCard] = useState<WordCard | null>(null);
  const [hintOpen, setHintOpen] = useState(false);
  const [left, setLeft] = useState<number>(seconds);
  const [round, setRound] = useState<Played[]>([]);

  const bagRef = useRef<WordCard[]>([]);
  const cardRef = useRef<WordCard | null>(null);
  const roundRef = useRef<Played[]>([]);
  const closedRef = useRef(false);
  const soundRef = useRef(sound);
  const endRef = useRef<() => void>(() => {});
  soundRef.current = sound;
  roundRef.current = round;

  const roster = mode === "teams" ? teams : players;
  const setRoster = mode === "teams" ? setTeams : setPlayers;
  const namePool = mode === "teams" ? TEAM_NAMES : PLAYER_NAMES;
  const team = roster[turn % roster.length];
  const roundScore = round.reduce((sum, item) => {
    if (item.mark === "guess") return sum + 1;
    if (item.mark === "taboo") return sum - 1;
    return sum;
  }, 0);

  function poolFor(selected: DeckId[]) {
    const on = new Set(selected);
    return WORDS.filter((word) => {
      if (!isPlayable(word)) return false;
      if (word.level === "hard") return on.has("hard");
      return on.has(word.source);
    });
  }

  useEffect(() => {
    const raw = localStorage.getItem("alias-decks");
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          const next = parsed.filter(
            (id): id is DeckId => id === "glossary" || id === "insight" || id === "hard",
          );
          if (next.length > 0) setDecks(next);
        }
      } catch {
        /* keep the default pair */
      }
    }
    const rawMode = localStorage.getItem("alias-mode");
    if (rawMode === "teams" || rawMode === "circle") setMode(rawMode);
    setDecksReady(true);
  }, []);

  useEffect(() => {
    if (!decksReady) return;
    localStorage.setItem("alias-decks", JSON.stringify(decks));
    localStorage.setItem("alias-mode", mode);
  }, [decks, decksReady, mode]);

  function draw(bag: WordCard[]) {
    const next = bag[0] ?? null;
    bagRef.current = bag.slice(1);
    cardRef.current = next;
    setCard(next);
    setHintOpen(false);
    return next;
  }

  function beginMatch() {
    const named = roster.map((item, index) => ({
      ...item,
      name: item.name.trim() || namePool[index % namePool.length],
      score: 0,
    }));
    setRoster(named);
    bagRef.current = shuffle(poolFor(decks));
    setTurn(0);
    setRound([]);
    setPhase("ready");
  }

  function startTurn() {
    if (bagRef.current.length === 0) bagRef.current = shuffle(poolFor(decks));
    closedRef.current = false;
    setRound([]);
    setLeft(seconds);
    setPhase("play");
    draw(bagRef.current);
  }

  function finishTurn(played: Played[]) {
    if (closedRef.current) return;
    closedRef.current = true;
    cardRef.current = null;
    const delta = played.reduce((sum, item) => {
      if (item.mark === "guess") return sum + 1;
      if (item.mark === "taboo") return sum - 1;
      return sum;
    }, 0);
    const nextTeams = roster.map((item, index) =>
      index === turn % roster.length ? { ...item, score: item.score + delta } : item,
    );
    setRoster(nextTeams);
    setRound(played);
    const leader = [...nextTeams].sort((a, b) => b.score - a.score)[0];
    setPhase(leader && leader.score >= goal ? "win" : "review");
  }

  endRef.current = () => {
    if (closedRef.current) return;
    // Keep the current word visible so everyone can still guess it.
    if (soundRef.current) ring();
    setLeft(0);
    setPhase("common");
  };

  function mark(kind: Mark) {
    if (!card || phase !== "play" || !team) return;
    const played = [...roundRef.current, { card, mark: kind, ownerId: team.id }];
    roundRef.current = played;
    setRound(played);
    if (kind === "skip") bagRef.current = [...bagRef.current, card];
    if (bagRef.current.length === 0) {
      finishTurn(played);
      return;
    }
    draw(bagRef.current);
  }

  function togglePlayed(index: number) {
    const item = roundRef.current[index];
    if (!item || (phase !== "review" && phase !== "win")) return;
    const guessed = item.mark !== "guess";
    const nextMark: Mark = guessed ? "guess" : "skip";
    const nextRound = roundRef.current.map((entry, i) =>
      i === index ? { ...entry, mark: nextMark } : entry,
    );
    roundRef.current = nextRound;
    setRound(nextRound);
    const nextRoster = roster.map((side) =>
      side.id === item.ownerId ? { ...side, score: side.score + (guessed ? 1 : -1) } : side,
    );
    setRoster(nextRoster);
    if (guessed) {
      const at = bagRef.current.findIndex((word) => word.id === item.card.id);
      if (at >= 0) bagRef.current = bagRef.current.filter((_, i) => i !== at);
    } else {
      bagRef.current = [...bagRef.current, item.card];
    }
    const leader = [...nextRoster].sort((a, b) => b.score - a.score)[0];
    if (leader && leader.score >= goal) setPhase("win");
    else if (phase === "win") setPhase("review");
  }

  useEffect(() => {
    if (phase !== "play") return;
    const started = performance.now();
    const total = seconds * 1000;
    let lastBeep: number = seconds;
    let frame = 0;
    const tick = (now: number) => {
      const remain = Math.max(0, total - (now - started));
      const secs = Math.ceil(remain / 1000);
      setLeft(secs);
      if (soundRef.current && secs <= 5 && secs > 0 && secs < lastBeep) {
        lastBeep = secs;
        beep(secs === 1 ? 880 : 660, 120);
      }
      if (remain <= 0) {
        endRef.current();
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [phase, seconds]);

  function awardLastWord(winnerId: string) {
    if (closedRef.current || !cardRef.current) return;
    const played = [...roundRef.current, { card: cardRef.current, mark: "guess" as Mark, ownerId: winnerId }];
    roundRef.current = played;
    const explainingIdx = turn % roster.length;
    const deltaExplaining = played.slice(0, -1).reduce((sum, item) => {
      if (item.mark === "guess") return sum + 1;
      if (item.mark === "taboo") return sum - 1;
      return sum;
    }, 0);
    const next = roster.map((item, index) => {
      let score = item.score;
      if (index === explainingIdx) score += deltaExplaining;
      if (item.id === winnerId) score += 1;
      return { ...item, score };
    });
    closedRef.current = true;
    cardRef.current = null;
    setRoster(next);
    setRound(played);
    const leader = [...next].sort((a, b) => b.score - a.score)[0];
    setPhase(leader && leader.score >= goal ? "win" : "review");
  }

  const hot = left <= 5;
  const playing = phase === "play" || phase === "common";

  return (
    <main className="app-shell">
      {phase === "setup" ? (
        <header className="flex items-start justify-between gap-3">
          <div>
            <h1 className="app-title">Библейский Алиас</h1>
            <p className="app-kicker">Партия на одном телефоне</p>
          </div>
          <SoundButton sound={sound} onToggle={() => setSound((on) => !on)} />
        </header>
      ) : phase === "lexicon" ? null : (
        <header className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-lg font-semibold tracking-tight">{team?.name}</p>
            <p className="text-sm text-muted">
              {mode === "circle" ? "объясняет всем · " : ""}
              {team?.score ?? 0} из {goal}
            </p>
          </div>
          {playing ? (
            <TimerRing left={phase === "common" ? 0 : left} total={seconds} hot={hot || phase === "common"} />
          ) : (
            <SoundButton sound={sound} onToggle={() => setSound((on) => !on)} />
          )}
        </header>
      )}

      {phase !== "setup" && phase !== "lexicon" ? <Scores teams={roster} activeId={team?.id} /> : null}

      {phase === "setup" ? (
        <Setup
          counts={counts}
          decks={decks}
          seconds={seconds}
          goal={goal}
          mode={mode}
          roster={roster}
          onDecks={setDecks}
          onSeconds={setSeconds}
          onGoal={setGoal}
          onMode={setMode}
          onRoster={setRoster}
          onBrowse={() => setPhase("lexicon")}
          onStart={beginMatch}
        />
      ) : null}

      {phase === "lexicon" ? <Lexicon onBack={() => setPhase("setup")} /> : null}

      {phase === "ready" && team ? (
        <section className="play-stage">
          <div className="deck">
            <div className="deck-back" />
            <div className="deck-mid" />
            <div className="play-card">
              <p className="play-kicker">Передайте телефон</p>
              <h2 className="play-word">{team.name}</h2>
              <p className="max-w-xs text-sm leading-relaxed text-muted">
                {mode === "circle"
                  ? "Этот человек объясняет всем. Остальные отгадывают. Слово называть нельзя."
                  : "Объясняйте смысл. Само слово называть нельзя."}{" "}
                {seconds} секунд на ход.
              </p>
            </div>
          </div>
          <button type="button" onClick={startTurn} className="btn-primary">
            Поехали
          </button>
          <button type="button" onClick={() => setPhase("setup")} className="btn-quiet">
            Настройки
          </button>
        </section>
      ) : null}

      {phase === "play" && team && card ? (
        <section className="play-stage">
          <div className="deck">
            <div className="deck-back" />
            <div className="deck-mid" />
            <div className="play-card">
              <div
                className={hot ? "meter meter-hot" : "meter"}
                style={{ transform: `scaleX(${seconds > 0 ? left / seconds : 0})` }}
              />
              <p className="play-kicker">{deckName(card)}</p>
              <h2 key={card.id} className="play-word word-in">
                {card.term}
              </h2>
              <button
                type="button"
                aria-expanded={hintOpen}
                onClick={() => setHintOpen((open) => !open)}
                className="hint-btn"
              >
                {hintOpen ? card.hint : "Подсказка"}
              </button>
            </div>
          </div>
          <div className="play-actions">
            <button type="button" onClick={() => mark("guess")} className="action action-guess">
              <Check size={22} /> Угадали
            </button>
            <button type="button" onClick={() => mark("skip")} className="action action-skip">
              <SkipForward size={22} /> Пропустить
            </button>
          </div>
        </section>
      ) : null}

      {phase === "common" && card ? (
        <section className="flex flex-1 flex-col">
          <div className="word-card">
            <p className="text-sm font-semibold text-accent">Общее слово</p>
            <h2 className="word">{card.term}</h2>
            <p className="max-w-xs text-sm leading-relaxed text-muted">
              {mode === "circle" ? "Время вышло. Засчитайте слово, если его успели назвать." : "Обе команды могут отгадывать."}
            </p>
            {hintOpen ? (
              <p className="max-w-xs text-sm leading-relaxed text-muted">{card.hint}</p>
            ) : (
              <button type="button" onClick={() => setHintOpen(true)} className="hint-btn">
                Подсказка
              </button>
            )}
          </div>
          <div className="mt-4 grid gap-2">
            {mode === "circle" ? (
              <button
                type="button"
                onClick={() => awardLastWord(team.id)}
                className="btn-primary"
              >
                <Check size={18} /> Угадали
              </button>
            ) : (
              roster.map((t) => (
                <button key={t.id} type="button" onClick={() => awardLastWord(t.id)} className="btn-primary">
                  <Check size={18} /> {t.name}
                </button>
              ))
            )}
            <button
              type="button"
              onClick={() => {
                if (closedRef.current) return;
                bagRef.current = [card, ...bagRef.current];
                cardRef.current = null;
                finishTurn(roundRef.current);
              }}
              className="btn-secondary"
            >
              <SkipForward size={18} /> Никто не угадал
            </button>
          </div>
        </section>
      ) : null}

      {phase === "review" && team ? (
        <Review
          team={team}
          delta={roundScore}
          round={round}
          onNext={() => {
            setTurn((n) => n + 1);
            setPhase("ready");
          }}
          onToggle={togglePlayed}
          nextLabel={mode === "circle" ? "Следующий" : "Следующая команда"}
        />
      ) : null}

      {phase === "win" ? (
        <section className="flex flex-1 flex-col">
          <div className="word-card">
            <p className="text-sm text-muted">Победа</p>
            <h2 className="word">{[...roster].sort((a, b) => b.score - a.score)[0]?.name}</h2>
          </div>
          <div className="group mt-4">
            {[...roster]
              .sort((a, b) => b.score - a.score)
              .map((item) => (
                <div key={item.id} className="row justify-between">
                  <span className="font-medium">{item.name}</span>
                  <span className="font-semibold tabular-nums">{item.score}</span>
                </div>
              ))}
          </div>
          {round.length > 0 ? <RoundList round={round} onToggle={togglePlayed} /> : null}
          <button type="button" onClick={() => setPhase("setup")} className="btn-primary mt-4">
            Новая партия
          </button>
        </section>
      ) : null}
    </main>
  );
}

function TimerRing({ left, total, hot }: { left: number; total: number; hot: boolean }) {
  const pct = total <= 0 ? 0 : Math.max(0, Math.min(100, (left / total) * 100));
  return (
    <div className={hot ? "ring ring-hot" : "ring"} aria-label={`${left} секунд`}>
      <svg viewBox="0 0 36 36" className="ring-svg" aria-hidden>
        <circle cx="18" cy="18" r="15.5" className="ring-track" />
        <circle cx="18" cy="18" r="15.5" className="ring-value" pathLength={100} strokeDasharray={`${pct} 100`} />
      </svg>
      <span className="ring-num">{left}</span>
    </div>
  );
}

function deckName(card: WordCard) {
  if (card.level === "hard") return "Сложные";
  return card.source === "glossary" ? "Словарь" : "Понимание Писания";
}

function SoundButton({ sound, onToggle }: { sound: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-label={sound ? "Выключить звук" : "Включить звук"}
      onClick={onToggle}
      className="icon-btn"
    >
      {sound ? <Volume2 size={18} /> : <VolumeX size={18} />}
    </button>
  );
}

function Scores({ teams, activeId }: { teams: Team[]; activeId?: string }) {
  return (
    <div className="score-row">
      {teams.map((item) => (
        <div key={item.id} className={item.id === activeId ? "score score-live" : "score"}>
          <span className="max-w-28 truncate">{item.name}</span>
          <strong>{item.score}</strong>
        </div>
      ))}
    </div>
  );
}

function Setup({
  counts,
  decks,
  seconds,
  goal,
  mode,
  roster,
  onDecks,
  onSeconds,
  onGoal,
  onMode,
  onRoster,
  onBrowse,
  onStart,
}: {
  counts: Record<DeckId, number>;
  decks: DeckId[];
  seconds: number;
  goal: number;
  mode: PlayMode;
  roster: Team[];
  onDecks: (decks: DeckId[]) => void;
  onSeconds: (n: (typeof TIMES)[number]) => void;
  onGoal: (n: (typeof GOALS)[number]) => void;
  onMode: (mode: PlayMode) => void;
  onRoster: (roster: Team[]) => void;
  onBrowse: () => void;
  onStart: () => void;
}) {
  const options: { id: DeckId; title: string; note: string }[] = [
    { id: "glossary", title: "Словарь", note: `${counts.glossary}` },
    { id: "insight", title: "Понимание Писания", note: `${counts.insight}` },
    { id: "hard", title: "Сложные", note: `${counts.hard}` },
  ];
  const total = options.reduce((sum, option) => (decks.includes(option.id) ? sum + counts[option.id] : sum), 0);
  function toggle(id: DeckId) {
    onDecks(decks.includes(id) ? decks.filter((item) => item !== id) : [...decks, id]);
  }
  return (
    <section className="flex flex-1 flex-col gap-4">
      <div className="stage" aria-hidden>
        <div className="sheet sheet-back" />
        <div className="sheet sheet-mid" />
        <div className="sheet sheet-front">
          <p className="sheet-kicker">Объясни смысл</p>
          <p className="sheet-word">Ковчег</p>
          <p className="sheet-note">слово называть нельзя</p>
        </div>
      </div>
      <button type="button" onClick={onStart} disabled={total === 0} className="btn-primary">
        Играть
      </button>
      <div>
        <p className="section-label">Словари · {total} слов</p>
        <div className="grid gap-2">
          {options.map((option) => {
            const on = decks.includes(option.id);
            return (
              <button
                key={option.id}
                type="button"
                role="checkbox"
                aria-checked={on}
                onClick={() => toggle(option.id)}
                className={on ? "pick pick-on" : "pick"}
              >
                <span className="pick-check">
                  <Check size={16} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{option.title}</span>
                  <span className="pick-note">{option.note} слов</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <div>
        <p className="section-label">Время хода</p>
        <div className="group">
          <Choice values={TIMES} current={seconds} suffix=" с" onPick={onSeconds} />
        </div>
      </div>
      <div>
        <p className="section-label">Очков до победы</p>
        <div className="group">
          <Choice values={GOALS} current={goal} onPick={onGoal} />
        </div>
      </div>
      <div>
        <p className="section-label">{mode === "circle" ? "По кругу" : "Команды"}</p>
        <div className="group">
          <div className="segment">
            <button type="button" aria-pressed={mode === "teams"} onClick={() => onMode("teams")}>
              Команды
            </button>
            <button type="button" aria-pressed={mode === "circle"} onClick={() => onMode("circle")}>
              По кругу
            </button>
          </div>
          {roster.map((item, index) => (
            <div key={item.id} className="row gap-2">
              <input
                aria-label={mode === "circle" ? `Имя игрока ${index + 1}` : `Название команды ${index + 1}`}
                value={item.name}
                suppressHydrationWarning
                onChange={(event) =>
                  onRoster(roster.map((side) => (side.id === item.id ? { ...side, name: event.target.value } : side)))
                }
                className="field"
              />
              {roster.length > 2 ? (
                <button
                  type="button"
                  aria-label={mode === "circle" ? "Убрать игрока" : "Убрать команду"}
                  onClick={() => onRoster(roster.filter((side) => side.id !== item.id))}
                  className="text-link"
                >
                  Убрать
                </button>
              ) : null}
            </div>
          ))}
          {roster.length < (mode === "circle" ? 8 : 6) ? (
            <button
              type="button"
              onClick={() =>
                onRoster([
                  ...roster,
                  {
                    id: crypto.randomUUID(),
                    name: nextName(
                      roster.map((side) => side.name),
                      mode === "circle" ? PLAYER_NAMES : TEAM_NAMES,
                    ),
                    score: 0,
                  },
                ])
              }
              className="row font-medium text-accent"
            >
              <Plus size={18} /> {mode === "circle" ? "Добавить игрока" : "Добавить команду"}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              const pool = shuffle([...(mode === "circle" ? PLAYER_NAMES : TEAM_NAMES)]);
              onRoster(roster.map((side, index) => ({ ...side, name: pool[index % pool.length] })));
            }}
            className="row font-medium text-accent"
          >
            Другие имена
          </button>
        </div>
        <p className="mt-2 px-4 text-sm text-muted">
          {mode === "circle"
            ? "Один объясняет всем, потом телефон переходит к следующему."
            : "Команды по очереди объясняют своим."}
        </p>
      </div>
      <button type="button" onClick={onBrowse} className="btn-quiet">
        <BookOpen size={18} /> Смотреть словари
      </button>
    </section>
  );
}

function Choice<T extends number>({
  values,
  current,
  suffix = "",
  onPick,
}: {
  values: readonly T[];
  current: number;
  suffix?: string;
  onPick: (value: T) => void;
}) {
  return (
    <div className="segment">
      {values.map((value) => (
        <button key={value} type="button" aria-pressed={current === value} onClick={() => onPick(value)}>
          {value}
          {suffix}
        </button>
      ))}
    </div>
  );
}

function Review({
  team,
  delta,
  round,
  onNext,
  onToggle,
  nextLabel,
}: {
  team: Team;
  delta: number;
  round: Played[];
  onNext: () => void;
  onToggle: (index: number) => void;
  nextLabel: string;
}) {
  return (
    <section className="flex flex-1 flex-col">
      <div className="word-card">
        <p className="text-sm text-muted">Ход закрыт</p>
        <h2 className="word">{delta > 0 ? `+${delta}` : delta}</h2>
        <p className="text-sm text-muted">
          {team.name} · теперь {team.score}
        </p>
      </div>
      <p className="mt-4 px-1 text-sm text-muted">Галочка — угадано. Можно поправить.</p>
      <RoundList round={round} onToggle={onToggle} />
      <button type="button" onClick={onNext} className="btn-primary mt-4">
        {nextLabel}
      </button>
    </section>
  );
}

function RoundList({ round, onToggle }: { round: Played[]; onToggle: (index: number) => void }) {
  if (round.length === 0) {
    return <p className="mt-4 text-center text-sm text-muted">За этот ход слов не было.</p>;
  }
  return (
    <ul className="group mt-4">
      {round.map((item, index) => {
        const guessed = item.mark === "guess";
        return (
          <li key={`${item.card.id}-${index}`} className="word-sheet">
            <button
              type="button"
              role="checkbox"
              aria-checked={guessed}
              onClick={() => onToggle(index)}
              className="check-row"
            >
              <span className={guessed ? "pick-check check-on" : "pick-check"}>
                <Check size={16} strokeWidth={2.5} />
              </span>
              <span className="word-sheet-term">{item.card.term}</span>
            </button>
            <LibraryLink docid={item.card.docid} />
          </li>
        );
      })}
    </ul>
  );
}

function LibraryLink({ docid }: { docid: string }) {
  return (
    <a className="lib-btn" href={libraryUrl(docid)} target="_blank" rel="noreferrer noopener">
      <BookOpen size={16} />
      JW Library
    </a>
  );
}

const LETTERS = "АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ".split("");

const LEXICONS: { id: LexiconId; title: string }[] = [
  { id: "glossary", title: "Словарь" },
  { id: "insight", title: "Понимание" },
  { id: "hard", title: "Сложные" },
];

function Lexicon({ onBack }: { onBack: () => void }) {
  const [lexicon, setLexicon] = useState<LexiconId>("glossary");
  const [letter, setLetter] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  const words = useMemo(() => {
    if (lexicon === "hard") return WORDS.filter((w) => isPlayable(w) && w.level === "hard");
    return WORDS.filter((w) => isPlayable(w) && w.level !== "hard" && w.source === lexicon);
  }, [lexicon]);

  const byLetter = useMemo(() => {
    const map = new Map<string, WordCard[]>();
    for (const word of words) {
      const first = word.term[0]?.toUpperCase() ?? "";
      if (!map.has(first)) map.set(first, []);
      map.get(first)!.push(word);
    }
    return map;
  }, [words]);

  const needle = query.trim().toLowerCase();
  const found = needle
    ? words.filter((w) => w.term.toLowerCase().includes(needle) || (w.hint ?? "").toLowerCase().includes(needle))
    : letter
      ? (byLetter.get(letter) ?? [])
      : words;
  const shown = found.slice(0, 80);

  return (
    <section className="flex flex-1 flex-col gap-3">
      <div className="flex items-center justify-between">
        <button type="button" onClick={onBack} className="back-link">
          <ChevronLeft size={22} /> Игра
        </button>
        <h2 className="text-lg font-semibold">Словари</h2>
        <span className="w-16" />
      </div>
      <div className="segment">
        {LEXICONS.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={lexicon === item.id}
            onClick={() => {
              setLexicon(item.id);
              setLetter(null);
              setQuery("");
              setOpenId(null);
            }}
          >
            {item.title}
          </button>
        ))}
      </div>
      <div className="search">
        <Search size={16} className="text-muted" />
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setLetter(null);
            setOpenId(null);
          }}
          placeholder="Поиск"
          aria-label="Поиск"
        />
      </div>
      <div className="letter-row">
        {LETTERS.map((item) => {
          const has = (byLetter.get(item) ?? []).length > 0;
          return (
            <button
              key={item}
              type="button"
              disabled={!has}
              aria-pressed={letter === item}
              onClick={() => {
                setLetter(item);
                setQuery("");
                setOpenId(null);
              }}
              className="letter"
            >
              {item}
            </button>
          );
        })}
      </div>
      <p className="px-1 text-sm text-muted">
        {needle
          ? found.length === 0
            ? "Ничего не нашлось"
            : `Найдено ${found.length}${found.length > shown.length ? `, показаны ${shown.length}` : ""}`
          : letter
            ? `${shown.length} на «${letter}»`
            : `${words.length} слов`}
      </p>
      <ul className="group">
        {shown.map((word) => {
          const open = openId === word.id;
          return (
            <li key={word.id}>
              <div className="lex-row">
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => setOpenId(open ? null : word.id)}
                  className="lex-term"
                >
                  {word.term}
                </button>
                <LibraryLink docid={word.docid} />
              </div>
              {open && word.hint ? <p className="px-4 pb-3 text-sm leading-relaxed text-muted">{word.hint}</p> : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
