"""Unit tests for RapidFuzz matching and ranking engine."""

import time
from typing import List

from quicklaunch.frecency import FrecencyStore
from quicklaunch.matcher import FuzzyMatcher
from quicklaunch.models import ItemType, LauncherItem


def test_empty_query_returns_frecency_ranked(sample_items: List[LauncherItem], frecency_store: FrecencyStore) -> None:
    """Empty query should return items ordered by frecency score."""
    now = time.time()
    # Boost quicklaunch
    for _ in range(5):
        frecency_store.record_access("vscode:/home/user/Projects/quicklaunch", timestamp=now)

    matcher = FuzzyMatcher(frecency_store=frecency_store, frecency_weight=0.3)
    results = matcher.search("", sample_items, limit=10)

    assert len(results) == len(sample_items)
    assert results[0].id == "vscode:/home/user/Projects/quicklaunch"


def test_exact_and_prefix_match(sample_items: List[LauncherItem]) -> None:
    """Exact and prefix matches should score highest."""
    matcher = FuzzyMatcher()

    # Exact match
    res_exact = matcher.search("quicklaunch", sample_items)
    assert len(res_exact) > 0
    assert res_exact[0].title == "quicklaunch"
    assert res_exact[0].score >= 95.0

    # Prefix match
    res_prefix = matcher.search("dock", sample_items)
    assert len(res_prefix) > 0
    assert res_prefix[0].title == "Docker Containers"


def test_acronym_match(sample_items: List[LauncherItem]) -> None:
    """Acronyms like 'spu' should match 'System Package Update'."""
    matcher = FuzzyMatcher()
    results = matcher.search("spu", sample_items)

    assert len(results) > 0
    assert results[0].title == "System Package Update"


def test_tag_and_command_search(sample_items: List[LauncherItem]) -> None:
    """Querying a tag or command text should locate the item."""
    matcher = FuzzyMatcher()

    # Match by tag 'laravel'
    res_tag = matcher.search("laravel", sample_items)
    assert len(res_tag) > 0
    assert res_tag[0].title == "Ecommerce-ERP"

    # Match by command substring 'apt update'
    res_cmd = matcher.search("apt update", sample_items)
    assert len(res_cmd) > 0
    assert res_cmd[0].title == "System Package Update"


def test_frecency_boosts_ranking(sample_items: List[LauncherItem], frecency_store: FrecencyStore) -> None:
    """Frecency should elevate an item when two items have similar fuzzy scores."""
    extra_items = [
        LauncherItem(
            id="cmd:test1",
            title="Update Packages Cache",
            subtitle="sudo apt update",
            item_type=ItemType.COMMAND,
            source_id="commands",
        ),
        LauncherItem(
            id="cmd:test2",
            title="Update Kernel Modules",
            subtitle="sudo update-initramfs",
            item_type=ItemType.COMMAND,
            source_id="commands",
        ),
    ]

    now = time.time()
    # Heavily use test2
    for _ in range(10):
        frecency_store.record_access("cmd:test2", timestamp=now)

    matcher = FuzzyMatcher(frecency_store=frecency_store, frecency_weight=0.35)
    results = matcher.search("Update", extra_items)

    assert results[0].id == "cmd:test2"
