import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  BookOpen,
  Check,
  Plus,
  Search,
  SkipForward,
  Timer,
  Trophy,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { WORDS, isPlayable, libraryUrl, webUrl, type WordCard } from "@/data/words";

type DeckId = "glossary" | "insight" | "hard";
type LexiconId = DeckId;
type Phase = "setup" | "lexicon" | "ready" | "play" | "common" | "review" | "win";
type Mark = "guess" | "skip" | "taboo";
type Team = { id: string; name: string; score: number };
type Played = { card: WordCard; mark: Mark };

const TIMES = [30, 45, 60, 90] as const;
const GOALS = [15, 25, 40] as const;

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
  const [teams, setTeams] = useState<Team[]>([
    { id: "a", name: "Команда 1", score: 0 },
    { id: "b", name: "Команда 2", score: 0 },
  ]);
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

  const team = teams[turn % teams.length];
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
    setDecksReady(true);
  }, []);

  useEffect(() => {
    if (!decksReady) return;
    localStorage.setItem("alias-decks", JSON.stringify(decks));
  }, [decks, decksReady]);

  function draw(bag: WordCard[]) {
    const next = bag[0] ?? null;
    bagRef.current = bag.slice(1);
    cardRef.current = next;
    setCard(next);
    setHintOpen(false);
    return next;
  }

  function beginMatch() {
    const named = teams.map((item, index) => ({
      ...item,
      name: item.name.trim() || `Команда ${index + 1}`,
      score: 0,
    }));
    setTeams(named);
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
    const nextTeams = teams.map((item, index) =>
      index === turn % teams.length ? { ...item, score: item.score + delta } : item,
    );
    setTeams(nextTeams);
    setRound(played);
    const leader = [...nextTeams].sort((a, b) => b.score - a.score)[0];
    setPhase(leader && leader.score >= goal ? "win" : "review");
  }

  endRef.current = () => {
    if (closedRef.current) return;
    // Keep the current word visible and open it for both teams.
    if (soundRef.current) ring();
    setLeft(0);
    setPhase("common");
  };

  function mark(kind: Mark) {
    if (!card || phase !== "play") return;
    const played = [...roundRef.current, { card, mark: kind }];
    roundRef.current = played;
    setRound(played);
    if (kind === "skip") bagRef.current = [...bagRef.current, card];
    if (bagRef.current.length === 0) {
      finishTurn(played);
      return;
    }
    draw(bagRef.current);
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

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-lg flex-col px-4 py-6">
      <header className="mb-5 flex items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold tracking-[0.18em] text-muted uppercase">
            Партия на одном телефоне
          </p>
          <h1 className="font-display text-3xl leading-none font-semibold text-ink">
            Библейский Алиас
          </h1>
        </div>
        <button
          type="button"
          aria-label={sound ? "Выключить звук" : "Включить звук"}
          onClick={() => setSound((on) => !on)}
          className="grid size-11 place-items-center rounded-full border border-line bg-card text-ink"
        >
          {sound ? <Volume2 size={18} /> : <VolumeX size={18} />}
        </button>
      </header>

      {phase === "setup" ? (
        <Setup
          counts={counts}
          decks={decks}
          seconds={seconds}
          goal={goal}
          teams={teams}
          onDecks={setDecks}
          onSeconds={setSeconds}
          onGoal={setGoal}
          onTeams={setTeams}
          onBrowse={() => setPhase("lexicon")}
          onStart={beginMatch}
        />
      ) : null}

      {phase === "lexicon" ? <Lexicon onBack={() => setPhase("setup")} /> : null}

      {phase === "ready" && team ? (
        <section className="flex flex-1 flex-col">
          <Sheet>
            <p className="text-xs font-semibold tracking-[0.16em] text-muted uppercase">Ход</p>
            <h2 className="font-display mt-2 text-4xl leading-tight font-semibold">{team.name}</h2>
            <p className="mt-3 text-base leading-relaxed text-muted">
              Передайте телефон объясняющему. Слово называть нельзя — только смысл.
            </p>
            <p className="mt-4 text-sm text-ink">
              {seconds} с · до {goal} очков · в колоде {poolFor(decks).length}
            </p>
          </Sheet>
          <div className="mt-auto grid gap-3 pt-6">
            <button type="button" onClick={() => setPhase("setup")} className="btn-quiet">
              Настройки
            </button>
            <button type="button" onClick={startTurn} className="btn-wax">
              Поехали
            </button>
          </div>
        </section>
      ) : null}

      {phase === "play" && team && card ? (
        <section className="flex flex-1 flex-col">
          <div className="mb-3 flex items-center justify-between gap-3">
            <span className="text-sm font-semibold">{team.name}</span>
            <div
              className={`flex min-w-24 flex-col items-center rounded-card border px-4 py-2 ${
                left <= 5 ? "border-wax bg-wax/10 text-wax" : "border-line bg-card text-ink"
              }`}
            >
              <span className="text-[10px] font-semibold tracking-[0.14em] text-muted uppercase">
                Осталось
              </span>
              <span className="font-display text-4xl leading-none font-semibold tabular-nums">
                {left}
              </span>
            </div>
          </div>
          <Sheet className="flex flex-1 flex-col">
            <p className="text-xs font-semibold tracking-[0.16em] text-muted uppercase">
              {card.level === "hard"
                ? "Сложные"
                : card.source === "glossary"
                  ? "Словарь"
                  : "Понимание Писания"}
            </p>
            <h2 className="font-display mt-3 text-4xl leading-[1.1] font-semibold text-balance">
              {card.term}
            </h2>
            <button
              type="button"
              aria-expanded={hintOpen}
              onClick={() => setHintOpen((open) => !open)}
              className="mt-5 text-left text-sm font-semibold text-olive"
            >
              {hintOpen ? card.hint : "Смысл для объясняющего"}
            </button>
          </Sheet>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <button type="button" onClick={() => mark("skip")} className="btn-quiet">
              <SkipForward size={18} /> Пропуск
            </button>
            <button type="button" onClick={() => mark("guess")} className="btn-olive">
              <Check size={18} /> Угадали
            </button>
            <button
              type="button"
              onClick={() => mark("taboo")}
              className="btn-quiet col-span-2"
            >
              <X size={18} /> Сказали слово · −1
            </button>
            <button type="button" onClick={() => endRef.current()} className="btn-quiet col-span-2">
              Закончить ход
            </button>
          </div>
        </section>
      ) : null}

      {phase === "common" && card ? (
        <section className="flex flex-1 flex-col">
          <div className="mb-3 flex items-center justify-between gap-3">
            <span className="text-sm font-semibold text-muted">Время вышло</span>
            <div className="flex min-w-24 flex-col items-center rounded-card border border-wax bg-wax/10 px-4 py-2 text-wax">
              <span className="text-[10px] font-semibold tracking-[0.14em] uppercase">Звонок</span>
              <span className="font-display text-4xl leading-none font-semibold tabular-nums">0</span>
            </div>
          </div>
          <Sheet className="flex flex-1 flex-col">
            <p className="text-xs font-semibold tracking-[0.16em] text-wax uppercase">
              Общее слово
            </p>
            <h2 className="font-display mt-3 text-4xl leading-[1.1] font-semibold text-balance">
              {card.term}
            </h2>
            <p className="mt-4 text-base leading-relaxed text-muted">
              Обе команды могут отгадывать. Нажмите кнопку команды, которая угадала, или пропуск.
            </p>
            {hintOpen ? (
              <p className="mt-3 text-sm leading-relaxed text-ink">{card.hint}</p>
            ) : (
              <button
                type="button"
                onClick={() => setHintOpen(true)}
                className="mt-4 text-left text-sm font-semibold text-olive"
              >
                Смысл (если нужно)
              </button>
            )}
          </Sheet>
          <div className="mt-4 grid gap-3">
            {teams.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  if (closedRef.current) return;
                  const played = [...roundRef.current, { card, mark: "guess" as Mark }];
                  roundRef.current = played;
                  // Credit the guessing team (may be different from the explaining team)
                  const explainingIdx = turn % teams.length;
                  const deltaExplaining = played
                    .slice(0, -1)
                    .reduce((sum, item) => {
                      if (item.mark === "guess") return sum + 1;
                      if (item.mark === "taboo") return sum - 1;
                      return sum;
                    }, 0);
                  const nextTeams = teams.map((item, index) => {
                    let score = item.score;
                    if (index === explainingIdx) score += deltaExplaining;
                    if (item.id === t.id) score += 1;
                    return { ...item, score };
                  });
                  closedRef.current = true;
                  cardRef.current = null;
                  setTeams(nextTeams);
                  setRound(played);
                  const leader = [...nextTeams].sort((a, b) => b.score - a.score)[0];
                  setPhase(leader && leader.score >= goal ? "win" : "review");
                }}
                className="btn-olive"
              >
                <Check size={18} /> Угадала: {t.name}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                if (closedRef.current) return;
                // Put the word back into the bag, finish without awarding it
                bagRef.current = [card, ...bagRef.current];
                cardRef.current = null;
                finishTurn(roundRef.current);
              }}
              className="btn-quiet"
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
        />
      ) : null}

      {phase === "win" ? (
        <section className="flex flex-1 flex-col">
          <Sheet>
            <Trophy className="text-wax" />
            <h2 className="font-display mt-3 text-4xl font-semibold">
              {[...teams].sort((a, b) => b.score - a.score)[0]?.name}
            </h2>
            <ul className="mt-4 grid gap-2">
              {[...teams]
                .sort((a, b) => b.score - a.score)
                .map((item) => (
                  <li key={item.id} className="flex justify-between border-b border-line py-2">
                    <span>{item.name}</span>
                    <span className="font-semibold tabular-nums">{item.score}</span>
                  </li>
                ))}
            </ul>
          </Sheet>
          {round.length > 0 ? <RoundList round={round} /> : null}
          <button type="button" onClick={() => setPhase("setup")} className="btn-wax mt-auto">
            Новая партия
          </button>
        </section>
      ) : null}

      {WORDS.length === 0 ? (
        <p className="mt-4 text-sm text-muted">Колода ещё собирается со страниц jw.org.</p>
      ) : null}
    </main>
  );
}

function Setup({
  counts,
  decks,
  seconds,
  goal,
  teams,
  onDecks,
  onSeconds,
  onGoal,
  onTeams,
  onBrowse,
  onStart,
}: {
  counts: Record<DeckId, number>;
  decks: DeckId[];
  seconds: number;
  goal: number;
  teams: Team[];
  onDecks: (decks: DeckId[]) => void;
  onSeconds: (n: (typeof TIMES)[number]) => void;
  onGoal: (n: (typeof GOALS)[number]) => void;
  onTeams: (teams: Team[]) => void;
  onBrowse: () => void;
  onStart: () => void;
}) {
  const options: { id: DeckId; title: string; note: string }[] = [
    { id: "glossary", title: "Словарь", note: `${counts.glossary} статей словаря` },
    { id: "insight", title: "Понимание Писания", note: `${counts.insight} знакомых имён и тем` },
    { id: "hard", title: "Сложные", note: `${counts.hard} редких имён и названий` },
  ];
  const selected = options.filter((option) => decks.includes(option.id));
  const total = selected.reduce((sum, option) => sum + counts[option.id], 0);
  function toggle(id: DeckId) {
    onDecks(decks.includes(id) ? decks.filter((item) => item !== id) : [...decks, id]);
  }
  return (
    <section className="flex flex-1 flex-col gap-6">
      <div>
        <h2 className="text-xs font-semibold tracking-[0.16em] text-muted uppercase">Откуда слова</h2>
        <p className="mt-2 text-sm text-muted">Поставьте галочку — словарь добавится в колоду.</p>
        <div className="mt-3 grid gap-2">
          {options.map((option) => {
            const on = decks.includes(option.id);
            return (
              <button
                key={option.id}
                type="button"
                role="checkbox"
                aria-checked={on}
                onClick={() => toggle(option.id)}
                className={`flex items-center gap-3 rounded-card border px-4 py-3 text-left ${
                  on ? "border-wax bg-card" : "border-line bg-paper"
                }`}
              >
                <span
                  className={`grid size-6 shrink-0 place-items-center rounded-md border ${
                    on ? "border-wax bg-wax text-card" : "border-line bg-card text-transparent"
                  }`}
                >
                  <Check size={14} />
                </span>
                <span>
                  <span className="block font-semibold">{option.title}</span>
                  <span className="text-sm text-muted">{option.note}</span>
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-sm text-ink">В игре {total} слов</p>
      </div>
      <Choice label="Время хода" values={TIMES} current={seconds} suffix=" с" onPick={onSeconds} />
      <Choice label="Очков до победы" values={GOALS} current={goal} onPick={onGoal} />
      <div>
        <h2 className="text-xs font-semibold tracking-[0.16em] text-muted uppercase">Команды</h2>
        <div className="mt-3 grid gap-2">
          {teams.map((item, index) => (
            <div key={item.id} className="flex gap-2">
              <input
                aria-label={`Название команды ${index + 1}`}
                value={item.name}
                onChange={(event) =>
                  onTeams(teams.map((team) => (team.id === item.id ? { ...team, name: event.target.value } : team)))
                }
                className="h-12 min-w-0 flex-1 rounded-card border border-line bg-card px-3 text-ink"
              />
              {teams.length > 2 ? (
                <button
                  type="button"
                  aria-label="Убрать команду"
                  onClick={() => onTeams(teams.filter((team) => team.id !== item.id))}
                  className="grid size-12 place-items-center rounded-card border border-line"
                >
                  <X size={16} />
                </button>
              ) : null}
            </div>
          ))}
          {teams.length < 6 ? (
            <button
              type="button"
              onClick={() =>
                onTeams([...teams, { id: crypto.randomUUID(), name: `Команда ${teams.length + 1}`, score: 0 }])
              }
              className="btn-quiet"
            >
              <Plus size={16} /> Добавить команду
            </button>
          ) : null}
        </div>
      </div>
      <button type="button" onClick={onBrowse} className="btn-quiet">
        <BookOpen size={16} /> Словари
      </button>
      <p className="text-sm leading-relaxed text-muted">
        После первого открытия партия и словари работают без интернета. Статьи на jw.org — только с сетью.
      </p>
      <button type="button" onClick={onStart} disabled={total === 0} className="btn-wax">
        К игре
      </button>
    </section>
  );
}

function Choice<T extends number>({
  label,
  values,
  current,
  suffix = "",
  onPick,
}: {
  label: string;
  values: readonly T[];
  current: number;
  suffix?: string;
  onPick: (value: T) => void;
}) {
  return (
    <div>
      <h2 className="text-xs font-semibold tracking-[0.16em] text-muted uppercase">{label}</h2>
      <div className="mt-3 flex flex-wrap gap-2">
        {values.map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => onPick(value)}
            className={`h-11 min-w-16 rounded-full border px-4 text-sm font-semibold ${
              current === value ? "border-ink bg-ink text-paper" : "border-line bg-card text-ink"
            }`}
          >
            {value}
            {suffix}
          </button>
        ))}
      </div>
    </div>
  );
}

function Review({
  team,
  delta,
  round,
  onNext,
}: {
  team: Team;
  delta: number;
  round: Played[];
  onNext: () => void;
}) {
  return (
    <section className="flex flex-1 flex-col">
      <Sheet>
        <p className="text-xs font-semibold tracking-[0.16em] text-muted uppercase">Ход закрыт</p>
        <h2 className="font-display mt-2 text-3xl font-semibold">{team.name}</h2>
        <p className="mt-2 text-lg">
          {delta > 0 ? `+${delta}` : delta} · теперь {team.score}
        </p>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          «JW Library» открывает статью в приложении. «jw.org» оставляет ту же статью в браузере.
        </p>
      </Sheet>
      <RoundList round={round} />
      <button type="button" onClick={onNext} className="btn-wax mt-4">
        Следующая команда
      </button>
    </section>
  );
}

function RoundList({ round }: { round: Played[] }) {
  if (round.length === 0) {
    return <p className="mt-4 text-sm text-muted">За этот ход слов не было.</p>;
  }
  return (
    <ul className="mt-4 grid gap-3">
      {round.map((item) => (
        <li key={`${item.card.docid}-${item.mark}`} className="rounded-card border border-line bg-card p-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-semibold">{item.card.term}</p>
              <p className="text-sm text-muted">
                {item.mark === "guess" ? "+1" : item.mark === "taboo" ? "−1" : "пропуск"}
              </p>
            </div>
            <BookOpen size={16} className="mt-1 text-muted" />
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <a
              className="btn-wax no-underline"
              href={libraryUrl(item.card.docid)}
              target="_blank"
              rel="noreferrer noopener"
            >
              JW Library
            </a>
            <a
              className="btn-quiet no-underline"
              href={webUrl(item.card.docid)}
              target="_blank"
              rel="noreferrer noopener"
            >
              jw.org
            </a>
          </div>
        </li>
      ))}
    </ul>
  );
}

function Sheet({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-card border border-line bg-card p-5 ${className}`}>{children}</div>;
}

const LETTERS = "АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ".split("");

const LEXICONS: { id: LexiconId; title: string }[] = [
  { id: "glossary", title: "Словарь" },
  { id: "insight", title: "Понимание Писания" },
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
      ? byLetter.get(letter) ?? []
      : words;
  const shown = found.slice(0, 80);

  return (
    <section className="flex flex-1 flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={onBack} className="btn-quiet">
          Назад
        </button>
        <h2 className="font-display text-xl font-semibold">Словари</h2>
        <span className="w-16" />
      </div>
      <div className="flex flex-wrap gap-2">
        {LEXICONS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              setLexicon(item.id);
              setLetter(null);
              setQuery("");
              setOpenId(null);
            }}
            className={`rounded-full border px-3 py-1.5 text-sm font-semibold ${
              lexicon === item.id ? "border-ink bg-ink text-paper" : "border-line bg-card text-ink"
            }`}
          >
            {item.title}
          </button>
        ))}
      </div>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setLetter(null);
            setOpenId(null);
          }}
          placeholder="Поиск"
          className="h-11 w-full rounded-card border border-line bg-card pr-3 pl-10 text-ink"
        />
      </div>
      <div className="flex flex-wrap gap-1.5">
        {LETTERS.map((item) => {
          const has = (byLetter.get(item) ?? []).length > 0;
          const active = letter === item;
          return (
            <button
              key={item}
              type="button"
              disabled={!has}
              onClick={() => {
                setLetter(item);
                setQuery("");
                setOpenId(null);
              }}
              className={`grid size-9 shrink-0 place-items-center rounded-full border text-sm font-semibold ${
                active
                  ? "border-wax bg-wax text-card"
                  : has
                    ? "border-line bg-card text-ink"
                    : "border-transparent text-line"
              }`}
            >
              {item}
            </button>
          );
        })}
      </div>
      <p className="text-sm text-muted">
        {needle
          ? found.length === 0
            ? "Ничего не нашлось"
            : `Найдено ${found.length}${found.length > shown.length ? `, показаны ${shown.length}` : ""}`
          : letter
            ? `${shown.length} на «${letter}» · всего ${words.length}`
            : `Показаны ${shown.length} из ${words.length}. Можно выбрать букву или искать.`}
      </p>
      <ul className="grid gap-2">
        {shown.map((word) => {
          const open = openId === word.id;
          return (
            <li key={word.id} className="rounded-card border border-line bg-card">
              <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpenId(open ? null : word.id)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
              >
                <span className="font-semibold">{word.term}</span>
                <BookOpen size={16} className="shrink-0 text-muted" />
              </button>
              {open ? (
                <div className="px-4 pb-4">
                  {word.hint ? <p className="text-sm leading-relaxed text-ink">{word.hint}</p> : null}
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <a
                      className="btn-wax no-underline"
                      href={libraryUrl(word.docid)}
                      target="_blank"
                      rel="noreferrer noopener"
                    >
                      JW Library
                    </a>
                    <a
                      className="btn-quiet no-underline"
                      href={webUrl(word.docid)}
                      target="_blank"
                      rel="noreferrer noopener"
                    >
                      jw.org
                    </a>
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
