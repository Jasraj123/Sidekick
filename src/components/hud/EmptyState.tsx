export function EmptyState({ firstName }: { firstName?: string | null }) {
  const greeting = firstName
    ? `Hey ${firstName}, how can I help you today?`
    : "Hi, I'm your Sidekick. What can I help you with today?";

  return (
    <div className="flex flex-1 flex-col justify-center py-16">
      <p className="max-w-md text-[22px] leading-snug tracking-tight text-foreground">
        {greeting}
      </p>
    </div>
  );
}
