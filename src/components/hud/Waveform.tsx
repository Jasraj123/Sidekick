const BAR_COUNT = 22;

export function Waveform({ live }: { live: boolean }) {
  return (
    <div
      className="flex h-5 items-center gap-[2px]"
      aria-hidden
    >
      {Array.from({ length: BAR_COUNT }, (_, index) => (
        <span
          key={index}
          className="waveform-bar"
          data-live={live ? "true" : "false"}
          style={{
            animationDelay: live ? `${(index % 8) * 70}ms` : undefined,
          }}
        />
      ))}
    </div>
  );
}
