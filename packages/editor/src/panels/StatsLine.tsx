/** What a value says of itself by its colour: a count, what is as it should be, what a person should know. */
const TONES = { ink: 'text-ink', play: 'text-play', warn: 'text-warn' } as const;

/** One line of the stats box over the stage: the kernel's counters, and what a contribution adds under them (`stage.stats`). */
export function StatsLine({ label, value, tone = 'ink' }: { label: string; value: string | number; tone?: keyof typeof TONES }) {
  return (
    <div className="flex justify-between gap-4">
      <span>{label}</span>
      <span className={TONES[tone]}>{value}</span>
    </div>
  );
}
