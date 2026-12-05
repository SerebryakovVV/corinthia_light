"""One-time, read-only Corinthia import into a new Light database.

Uses the development database only as a schema template, never as data.
Refuses to overwrite an existing destination. Run with Python 3.10+.
"""

import argparse
from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
import tempfile


TABLES = ("tasks", "paths", "unsorted_tasks", "task_groups", "task_group_memberships")


def readonly(path):
    return sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True)


def task_text(name, description):
    # Preserve all original whitespace; strip only to detect empty descriptions.
    return name + "\n\n" + description if description and description.strip() else name


def check_database(connection):
    if connection.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
        raise ValueError("Database failed its SQLite integrity check")
    if connection.execute("PRAGMA foreign_key_check").fetchall():
        raise ValueError("Database has broken foreign-key references")
    parents = dict(connection.execute("SELECT id, parent_id FROM tasks"))
    for task_id in parents:
        seen = set()
        current = task_id
        while current is not None:
            if current in seen:
                raise ValueError("Task hierarchy contains a cycle")
            seen.add(current)
            current = parents[current]
    for (value,) in connection.execute("SELECT value FROM paths"):
        ids = [int(part) for part in value.split()]
        expected = []
        current = ids[-1] if ids else None
        while current is not None:
            expected.append(current)
            current = parents[current]
        if ids != expected[::-1]:
            raise ValueError("Saved path does not match the task hierarchy")
    gaps = connection.execute(
        "SELECT parent_id FROM tasks GROUP BY parent_id "
        "HAVING min(position) != 0 OR max(position) != count(*) - 1 "
        "OR count(DISTINCT position) != count(*)"
    ).fetchall()
    if gaps:
        raise ValueError("Task positions are not contiguous within each parent")


def migrate(source_path, template_path, target_path):
    source_path, template_path, target_path = (
        Path(p).resolve() for p in (source_path, template_path, target_path)
    )
    if target_path.exists():
        raise FileExistsError(f"Destination already exists; no data changed: {target_path}")

    # SQLite backup provides a consistent snapshot even while Corinthia is open.
    snapshot = sqlite3.connect(":memory:")
    try:
        with closing(readonly(source_path)) as source:
            source.backup(snapshot)
        check_database(snapshot)
        with closing(readonly(template_path)) as template:
            columns = [row[1] for row in template.execute("PRAGMA table_info(tasks)")]
            if columns != ["id", "name", "parent_id", "position"]:
                raise ValueError("Template does not have the current Light task schema")
            schema = []
            for table in TABLES:
                definition = template.execute(
                    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",
                    (table,),
                ).fetchone()
                if not definition:
                    raise ValueError(f"Missing Light template table: {table}")
                schema.append(definition[0])
            schema.extend(row[0] for row in template.execute(
                "SELECT sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL "
                "AND tbl_name IN ('tasks','paths','unsorted_tasks','task_groups','task_group_memberships')"
            ))

        tasks = snapshot.execute(
            "SELECT id, name, description, parent_id, position FROM tasks ORDER BY id"
        ).fetchall()
        expected = {
            "tasks": [(id_, task_text(name, desc), parent, pos)
                      for id_, name, desc, parent, pos in tasks],
            "paths": snapshot.execute("SELECT id, value FROM paths ORDER BY id").fetchall(),
            "unsorted_tasks": snapshot.execute(
                "SELECT id, name FROM unsorted_tasks ORDER BY id"
            ).fetchall(),
        }
        group_columns = [row[1] for row in snapshot.execute("PRAGMA table_info(task_groups)")]
        groups = snapshot.execute(
            "SELECT id, name, name_key, is_collapsed" +
            (", position" if "position" in group_columns else "") +
            " FROM task_groups ORDER BY " + ("position, id" if "position" in group_columns else "id")
        ).fetchall()
        expected["task_groups"] = [
            row if len(row) == 5 else (*row, position) for position, row in enumerate(groups)
        ]
        member_columns = [row[1] for row in snapshot.execute("PRAGMA table_info(task_group_memberships)")]
        memberships = snapshot.execute(
            "SELECT m.group_id, m.task_id" + (", m.position" if "position" in member_columns else "") +
            " FROM task_group_memberships m JOIN tasks t ON t.id = m.task_id ORDER BY m.group_id, " +
            ("m.position, m.task_id" if "position" in member_columns else "t.name COLLATE NOCASE, t.id")
        ).fetchall()
        expected["task_group_memberships"] = []
        group_positions = {}
        for row in memberships:
            position = group_positions.get(row[0], 0)
            expected["task_group_memberships"].append(row if len(row) == 3 else (*row, position))
            group_positions[row[0]] = position + 1

        target_path.parent.mkdir(parents=True, exist_ok=True)
        fd, staging_name = tempfile.mkstemp(prefix="light-import-", suffix=".db", dir=target_path.parent)
        os.close(fd)
        staging_path = Path(staging_name)
        try:
            connection = sqlite3.connect(staging_path)
            try:
                connection.execute("PRAGMA foreign_keys = ON")
                with connection:
                    connection.execute("BEGIN")
                    connection.execute("PRAGMA defer_foreign_keys = ON")
                    for sql in schema:
                        connection.execute(sql)
                    fields = {
                        "tasks": "id, name, parent_id, position",
                        "paths": "id, value",
                        "unsorted_tasks": "id, name",
                        "task_groups": "id, name, name_key, is_collapsed, position",
                        "task_group_memberships": "group_id, task_id, position",
                    }
                    for table in TABLES:
                        rows = expected[table]
                        if rows:
                            placeholders = ",".join("?" for _ in rows[0])
                            connection.executemany(
                                f"INSERT INTO {table} ({fields[table]}) VALUES ({placeholders})", rows
                            )
                    check_database(connection)
                    for table in TABLES:
                        actual = connection.execute(f"SELECT {fields[table]} FROM {table}").fetchall()
                        if sorted(actual) != sorted(expected[table]):
                            raise ValueError(f"Verification failed for {table}")
            finally:
                connection.close()
            # Publish the complete file atomically and fail if a destination appeared.
            os.link(staging_path, target_path)
        finally:
            staging_path.unlink(missing_ok=True)
        return {
            "source": str(source_path), "destination": str(target_path),
            "copied": {table: len(rows) for table, rows in expected.items()},
            "descriptions_merged": sum(bool(desc and desc.strip()) for _, _, desc, _, _ in tasks),
            "validation": "Exact record comparison, SQLite integrity, foreign keys, hierarchy, ordering and saved paths passed",
        }
    finally:
        snapshot.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--template", type=Path, default=Path(__file__).resolve().parents[1] / "db.db")
    parser.add_argument("--target", type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(migrate(args.source, args.template, args.target), indent=2))
