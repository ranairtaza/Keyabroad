export default function Loading() {
  return (
    <div className="max-w-7xl mx-auto space-y-6 animate-pulse p-2">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div className="h-8 w-56 rounded-lg bg-slate-200 dark:bg-slate-800" />
        <div className="flex gap-3">
          <div className="h-10 w-28 rounded-lg bg-slate-200 dark:bg-slate-800" />
          <div className="h-10 w-28 rounded-lg bg-slate-200 dark:bg-slate-800" />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        {[0, 1, 2, 3].map((idx) => (
          <div
            key={idx}
            className="h-28 rounded-2xl bg-slate-200/80 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-800"
          />
        ))}
      </div>

      <div className="h-80 rounded-2xl bg-slate-200/70 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800" />
    </div>
  );
}
