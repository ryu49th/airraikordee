export function Mark({ size, className = "" }: { size: number; className?: string }) {
  return <img src={import.meta.env.BASE_URL + "mark.svg"} alt="" width={size} height={size} className={"shrink-0 " + className} />;
}
