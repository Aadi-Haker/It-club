type DataLoadErrorProps = {
  message: string;
  isFetching: boolean;
  onRetry: () => void;
};

export function DataLoadError({ message, isFetching, onRetry }: DataLoadErrorProps) {
  return (
    <div aria-live="assertive" className="content-state" role="alert">
      <p>{message}</p>
      <button className="text-button" disabled={isFetching} onClick={onRetry} type="button">
        {isFetching ? "Trying again…" : "Try again"}
      </button>
    </div>
  );
}