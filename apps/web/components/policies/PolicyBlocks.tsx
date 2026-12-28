// Task 7.8 (DEC118 a): the blocks of a policy text (packages/i18n/src/policies.ts). Our own
// fixed text, never a member's. Below 48rem a table is one card with a divider between its rows and
// no visible column names (the owner's review of 7.8); the explicit roles and the hidden head keep
// the table, with its column names, for screen readers.
import { Fragment, type ReactNode } from "react";
import type { PolicyBlock } from "@souq/i18n";
import { cx } from "../../lib/cx";
import { Badge } from "../ui/Badge";
import styles from "./policies.module.css";

const INLINE = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)]+)\)|\{contact\}/g;

/** **strong**, [label](address) and {contact}; an address outside the site is left to right. */
function inline(text: string, contact: string): ReactNode {
  const parts: ReactNode[] = [];
  let from = 0;
  for (const match of text.matchAll(INLINE)) {
    const [whole, strong, label, href] = match;
    parts.push(text.slice(from, match.index));
    from = match.index + whole.length;
    if (strong !== undefined) {
      parts.push(<strong key={match.index}>{strong}</strong>);
    } else if (label !== undefined && href !== undefined) {
      const outside = !href.startsWith("/");
      parts.push(
        <a key={match.index} href={href} rel={outside ? "noopener noreferrer" : undefined}>
          {outside ? <bdi dir="ltr">{label}</bdi> : label}
        </a>,
      );
    } else {
      parts.push(
        <a key={match.index} href={`mailto:${contact}`} className={styles.contact}>
          <bdi dir="ltr">{contact}</bdi>
        </a>,
      );
    }
  }
  parts.push(text.slice(from));
  return parts;
}

function Table({ table, contact }: { table: NonNullable<PolicyBlock["table"]>; contact: string }) {
  const { badges } = table;
  const layout =
    badges !== undefined ? styles.badged : table.head.length === 2 ? styles.pairs : undefined;
  return (
    <table role="table" className={cx(styles.table, layout)}>
      <thead role="rowgroup">
        <tr role="row">
          {table.head.map((title) => (
            <th key={title} role="columnheader" scope="col">
              {title}
            </th>
          ))}
        </tr>
      </thead>
      <tbody role="rowgroup">
        {table.rows.map(([name = "", ...cells], rowIndex) => (
          <tr key={name} role="row">
            <th role="rowheader" scope="row">
              {inline(name, contact)}
            </th>
            {cells.map((cell, index) => (
              <td key={table.head[index + 1]} role="cell">
                {badges !== undefined && index === cells.length - 1 ? (
                  <>
                    <span className={styles.phoneOnly}>
                      <Badge variant="neutral">{badges[rowIndex]}</Badge>
                    </span>
                    <span className={styles.wideOnly}>{inline(cell, contact)}</span>
                  </>
                ) : (
                  inline(cell, contact)
                )}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Block({ block, contact }: { block: PolicyBlock; contact: string }) {
  if (block.h !== undefined) return <h3>{block.h}</h3>;
  if (block.table !== undefined) return <Table table={block.table} contact={contact} />;
  if (block.p !== undefined) return <p>{inline(block.p, contact)}</p>;
  const items = (block.ul ?? block.ol ?? []).map((item) => (
    <li key={item}>{inline(item, contact)}</li>
  ));
  return block.ol === undefined ? <ul>{items}</ul> : <ol>{items}</ol>;
}

export function PolicyBlocks({
  blocks,
  contact,
}: {
  blocks: readonly PolicyBlock[];
  contact: string;
}) {
  return (
    <div className={styles.blocks}>
      {blocks.map((block, index) => (
        <Fragment key={index}>
          <Block block={block} contact={contact} />
        </Fragment>
      ))}
    </div>
  );
}
