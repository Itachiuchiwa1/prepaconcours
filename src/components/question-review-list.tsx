import Link from "next/link";
import {
  QUESTION_STATUSES,
  QUESTION_STATUS_LABELS,
  type QuestionStatus,
  type ReviewDatabaseId,
} from "@/lib/question-review";

export type ReviewListItem = {
  id: ReviewDatabaseId;
  numero_source: number;
  enonce: string;
  statut: QuestionStatus;
  categorie: string;
  source: string;
};

export type ReviewFilterOptions = {
  id: ReviewDatabaseId;
  label: string;
};

export type QuestionReviewFilters = {
  status: QuestionStatus | "";
  category: string;
  source: string;
  search: string;
};

type QuestionReviewListProps = {
  items: ReviewListItem[];
  categories: ReviewFilterOptions[];
  sources: ReviewFilterOptions[];
  filters: QuestionReviewFilters;
  statusCounts: Record<QuestionStatus, number>;
  page: number;
  pageCount: number;
  totalCount: number;
  error: string | null;
};

function buildPageHref(filters: QuestionReviewFilters, page: number) {
  const params = new URLSearchParams();

  if (filters.status) params.set("statut", filters.status);
  if (filters.category) params.set("categorie", filters.category);
  if (filters.source) params.set("source", filters.source);
  if (filters.search) params.set("q", filters.search);
  if (page > 1) params.set("page", String(page));

  const query = params.toString();
  return `/questions${query ? `?${query}` : ""}#verification`;
}

function excerpt(value: string) {
  return value.length > 150 ? `${value.slice(0, 147)}…` : value;
}

export default function QuestionReviewList({
  items,
  categories,
  sources,
  filters,
  statusCounts,
  page,
  pageCount,
  totalCount,
  error,
}: QuestionReviewListProps) {
  return (
    <section
      className="question-review-section"
      id="verification"
      aria-labelledby="question-review-title"
    >
      <header className="question-review-heading">
        <div>
          <h2 className="pdf-section-title" id="question-review-title">
            Vérification des questions
          </h2>
          <p className="page-description">
            {totalCount} question(s) correspondent aux filtres.
          </p>
        </div>
      </header>

      <div className="question-status-counts" aria-label="Questions par statut">
        {QUESTION_STATUSES.map((status) => (
          <div className="question-status-count" key={status}>
            <span className={`question-status-badge status-${status}`}>
              {QUESTION_STATUS_LABELS[status]}
            </span>
            <strong>{statusCounts[status]}</strong>
          </div>
        ))}
      </div>

      <form className="question-review-filters" method="get" action="/questions">
        <label className="form-field">
          <span>Statut</span>
          <select name="statut" defaultValue={filters.status}>
            <option value="">Tous les statuts</option>
            {QUESTION_STATUSES.map((status) => (
              <option key={status} value={status}>
                {QUESTION_STATUS_LABELS[status]}
              </option>
            ))}
          </select>
        </label>
        <label className="form-field">
          <span>Catégorie</span>
          <select name="categorie" defaultValue={filters.category}>
            <option value="">Toutes les catégories</option>
            {categories.map((category) => (
              <option key={category.id} value={String(category.id)}>
                {category.label}
              </option>
            ))}
          </select>
        </label>
        <label className="form-field">
          <span>Source</span>
          <select name="source" defaultValue={filters.source}>
            <option value="">Toutes les sources</option>
            {sources.map((source) => (
              <option key={source.id} value={String(source.id)}>
                {source.label}
              </option>
            ))}
          </select>
        </label>
        <label className="form-field">
          <span>Recherche dans l’énoncé</span>
          <input
            type="search"
            name="q"
            defaultValue={filters.search}
            autoComplete="off"
          />
        </label>
        <button className="secondary-button question-filter-submit" type="submit">
          Filtrer
        </button>
      </form>

      {error && (
        <p className="pdf-feedback pdf-feedback-error" role="alert">
          {error}
        </p>
      )}

      {!error && items.length === 0 ? (
        <p className="pdf-empty-state">
          Aucune question ne correspond aux filtres.
        </p>
      ) : (
        <div className="question-review-table-wrap">
          <table className="question-review-table">
            <thead>
              <tr>
                <th scope="col">N°</th>
                <th scope="col">Énoncé</th>
                <th scope="col">Catégorie</th>
                <th scope="col">Source</th>
                <th scope="col">Statut</th>
                <th scope="col">
                  <span className="sr-only">Détail</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td data-label="N°">{item.numero_source}</td>
                  <td className="question-review-excerpt" data-label="Énoncé">
                    <span title={item.enonce}>{excerpt(item.enonce)}</span>
                  </td>
                  <td data-label="Catégorie">{item.categorie}</td>
                  <td data-label="Source">{item.source}</td>
                  <td data-label="Statut">
                    <span
                      className={`question-status-badge status-${item.statut}`}
                    >
                      {QUESTION_STATUS_LABELS[item.statut]}
                    </span>
                  </td>
                  <td data-label="Détail">
                    <Link
                      className="secondary-button question-detail-link"
                      href={`/questions/${encodeURIComponent(String(item.id))}`}
                    >
                      Examiner
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pageCount > 1 && (
        <nav className="question-pagination" aria-label="Pagination des questions">
          {page > 1 ? (
            <Link
              className="secondary-button"
              href={buildPageHref(filters, page - 1)}
            >
              Précédent
            </Link>
          ) : (
            <span />
          )}
          <span>
            Page {page} sur {pageCount}
          </span>
          {page < pageCount ? (
            <Link
              className="secondary-button"
              href={buildPageHref(filters, page + 1)}
            >
              Suivant
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </section>
  );
}
