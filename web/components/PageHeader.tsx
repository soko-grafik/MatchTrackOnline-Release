"use client";

interface PageHeaderProps {
  title: string;
  subtitle: React.ReactNode;
  rightElement?: React.ReactNode;
}

export default function PageHeader({
  title,
  subtitle,
  rightElement,
}: PageHeaderProps) {
  return (
    <header className="flex flex-col md:flex-row md:items-end justify-between gap-4 sm:gap-6 mb-6 sm:mb-8 pt-2 sm:pt-4">
      <div className="min-w-0">
        <h1 className="text-2xl sm:text-4xl font-black tracking-tighter text-gray-900 dark:text-zinc-100 uppercase italic leading-tight sm:leading-none break-words">
          {title}
        </h1>
        <p className="text-gray-500 dark:text-zinc-500 font-bold mt-2 uppercase tracking-[0.2em] text-[10px]">
          {subtitle}
        </p>
      </div>

      {rightElement && (
        <div className="flex items-center justify-end w-full md:w-auto gap-4">
          {rightElement}
        </div>
      )}
    </header>
  );
}
