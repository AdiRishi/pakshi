export const LessonsDone = ({ done, total }: { done: number; total: number }) => {
  const words = `${done} of ${total} lessons done`;
  return (
    <div>
      <progress value={done} max={total} aria-label={words} />
      <p>{words}</p>
    </div>
  );
};
