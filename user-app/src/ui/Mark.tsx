export function Mark({ size, className = "" }: { size: number; className?: string }) {
  const asset = size <= 32 ? "mark-small.svg" : "mark.svg";
  return <img src={import.meta.env.BASE_URL + asset} alt="" width={size} height={size} className={"shrink-0 " + className} />;
}
