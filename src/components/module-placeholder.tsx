type ModulePlaceholderProps = {
  title: string;
};

export default function ModulePlaceholder({
  title,
}: ModulePlaceholderProps) {
  return (
    <div className="page-container">
      <h1 className="page-heading">{title}</h1>
      <p className="module-message">Module à venir</p>
    </div>
  );
}
