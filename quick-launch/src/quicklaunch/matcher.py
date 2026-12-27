"""Fuzzy matching and ranking engine using RapidFuzz."""

from typing import List, Optional
import rapidfuzz
from rapidfuzz import fuzz

from quicklaunch.frecency import FrecencyStore
from quicklaunch.models import LauncherItem


class FuzzyMatcher:
    """Matches and ranks LauncherItems using RapidFuzz and frecency weighting."""

    def __init__(self, frecency_store: Optional[FrecencyStore] = None, frecency_weight: float = 0.25) -> None:
        self.frecency_store = frecency_store
        self.frecency_weight = max(0.0, min(1.0, frecency_weight))

    def _compute_acronym(self, text: str) -> str:
        """Extract acronym from text (e.g. 'Visual Studio Code' -> 'vsc')."""
        words = [w for w in text.replace("-", " ").replace("_", " ").split() if w]
        return "".join(w[0].lower() for w in words)

    def _score_item(self, item: LauncherItem, query: str, query_lower: str) -> float:
        """Compute fuzzy score (0.0 - 100.0) for an item against a query."""
        title_lower = item.title.lower()

        # 1. Title matching
        if title_lower == query_lower:
            title_score = 100.0
        elif title_lower.startswith(query_lower):
            # Proximity bonus for starting with query
            title_score = 90.0 + min(9.0, (len(query_lower) / max(1, len(title_lower))) * 9.0)
        elif f" {query_lower}" in f" {title_lower}":
            # Word boundary start bonus
            title_score = 85.0
        else:
            # Fuzzy match on title
            ratio = fuzz.WRatio(query, item.title)
            partial = fuzz.partial_ratio(query_lower, title_lower)
            title_score = max(ratio, partial * 0.9)

        # 2. Check acronym match (e.g., 'vsc' -> 'Visual Studio Code')
        acronym = self._compute_acronym(item.title)
        if acronym and query_lower in acronym:
            acronym_score = 88.0 if acronym.startswith(query_lower) else 75.0
            title_score = max(title_score, acronym_score)

        # 3. Score secondary fields (path, command, subtitle)
        secondary_score = 0.0
        secondary_targets = [item.subtitle]
        if item.path:
            secondary_targets.append(item.path)
        if item.command:
            secondary_targets.append(item.command)

        for target in secondary_targets:
            if not target:
                continue
            t_lower = target.lower()
            if t_lower == query_lower:
                score = 95.0
            elif t_lower.startswith(query_lower):
                score = 85.0
            elif query_lower in t_lower:
                score = 75.0
            else:
                score = fuzz.partial_ratio(query_lower, t_lower) * 0.7
            secondary_score = max(secondary_score, score)

        # 4. Score tags
        tag_score = 0.0
        if item.tags:
            for tag in item.tags:
                tag_lower = tag.lower()
                if tag_lower == query_lower:
                    tag_score = max(tag_score, 90.0)
                elif tag_lower.startswith(query_lower):
                    tag_score = max(tag_score, 82.0)
                elif query_lower in tag_lower:
                    tag_score = max(tag_score, 70.0)

        # The primary score is driven by the strongest matching field
        # Title matches are prioritized, followed by secondary and tags
        best_score = max(
            title_score,
            secondary_score * 0.90,
            tag_score * 0.85,
        )

        # Multi-field reinforcement bonus (if user matches across multiple fields)
        bonus = 0.0
        if title_score >= 60.0 and secondary_score >= 60.0:
            bonus += 3.0
        if title_score >= 60.0 and tag_score >= 60.0:
            bonus += 2.0

        return min(100.0, best_score + bonus)

    def search(
        self,
        query: str,
        items: List[LauncherItem],
        limit: int = 15,
        min_score: float = 35.0,
    ) -> List[LauncherItem]:
        """Filter and rank items based on query and frecency.

        If query is empty, returns items ranked purely by frecency score.
        If query is provided, performs fuzzy matching and applies frecency boost.
        """
        if not items:
            return []

        query = query.strip()

        # Handle empty query: return items ranked by frecency
        if not query:
            for item in items:
                frec_score = (
                    self.frecency_store.get_normalized_score(item.id)
                    if self.frecency_store
                    else 0.0
                )
                item.frecency_score = frec_score
                item.score = frec_score

            # Sort items with frecency descending, then alphabetically by title
            sorted_items = sorted(
                items, key=lambda x: (x.frecency_score, -len(x.title)), reverse=True
            )
            return sorted_items[:limit]

        query_lower = query.lower()
        scored_items: List[LauncherItem] = []

        for item in items:
            fuzzy_score = self._score_item(item, query, query_lower)

            # Filter out items that clearly don't match the query
            if fuzzy_score < min_score:
                continue

            frec_score = (
                self.frecency_store.get_normalized_score(item.id)
                if self.frecency_store
                else 0.0
            )
            item.frecency_score = frec_score

            # Apply frecency boost on items that matched the search query
            frecency_boost = frec_score * self.frecency_weight
            final_score = fuzzy_score + frecency_boost

            item.score = final_score
            scored_items.append(item)

        # Sort descending by final score, tiebreak with shorter title
        scored_items.sort(key=lambda x: (x.score, -len(x.title)), reverse=True)
        return scored_items[:limit]
