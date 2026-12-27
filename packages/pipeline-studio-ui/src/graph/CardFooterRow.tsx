import type { CSSProperties } from "react";
import { fonts } from "@scarn/design-tokens";
import type { CardFooter, CardFooterItem } from "./graph-decoration";
import { LetterIcon, PathIcon } from "./graph-icons";
import { palette } from "./graph-palette";
import { CARD_FOOTER_HEIGHT } from "./studio-graph-visuals";

const truncate: CSSProperties = {
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

/** A card's title row, which shrinks to leave room for its footer row. */
export const CARD_BODY_ROW: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  padding: "0 10px",
  flex: 1,
  minHeight: 0,
};

function FooterDot({ color }: { color: string }) {
  return (
    <span
      aria-hidden
      style={{
        position: "absolute",
        top: -3,
        right: -3,
        width: 8,
        height: 8,
        boxSizing: "border-box",
        borderRadius: "50%",
        background: color,
        border: `1.5px solid ${palette.bgElev}`,
      }}
    />
  );
}

function FooterItem({ item, lead }: { item: CardFooterItem; lead?: boolean }) {
  const style: CSSProperties = {
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    minWidth: 0,
    flexShrink: lead ? 1 : 0,
    fontSize: 11,
    lineHeight: "14px",
    fontFamily: lead ? fonts.mono : undefined,
    color: palette.textMuted,
  };
  const content = (
    <>
      {item.icon ? (
        <span
          style={{
            position: "relative",
            display: "inline-flex",
            flexShrink: 0,
          }}
        >
          {"letter" in item.icon ? (
            <LetterIcon
              letter={item.icon.letter}
              size={14}
              color={item.icon.color}
            />
          ) : (
            <PathIcon path={item.icon.path} size={14} color={item.icon.color} />
          )}
          {item.dot && !item.text ? <FooterDot color={item.dot} /> : null}
        </span>
      ) : null}
      {item.text ? <span style={truncate}>{item.text}</span> : null}
      {item.marked ? (
        <span
          aria-hidden
          data-marker
          style={{
            width: 6,
            height: 6,
            boxSizing: "border-box",
            borderRadius: "50%",
            border: `1.5px solid ${palette.accent}`,
            flexShrink: 0,
          }}
        />
      ) : null}
      {item.dot && item.text ? (
        <span
          aria-hidden
          style={{
            width: 6,
            height: 6,
            borderRadius: "50%",
            background: item.dot,
            flexShrink: 0,
          }}
        />
      ) : null}
    </>
  );
  const onSelect = item.onSelect;
  if (onSelect) {
    return (
      <button
        type="button"
        className="nodrag nopan pipeline-graph-footer-item"
        aria-label={item.label}
        title={item.label}
        data-status={item.status ?? undefined}
        onClick={(event) => {
          event.stopPropagation();
          onSelect();
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
        }}
        style={{
          ...style,
          margin: "0 -3px",
          padding: "2px 3px",
          border: 0,
          borderRadius: 4,
          background: "transparent",
          font: "inherit",
          fontFamily: style.fontFamily,
          cursor: "pointer",
        }}
      >
        {content}
      </button>
    );
  }
  return (
    <span
      role="img"
      aria-label={item.label}
      title={item.label}
      data-status={item.status ?? undefined}
      style={style}
    >
      {content}
    </span>
  );
}

/** A card's bottom row: where the step runs on the left, what it can use on the right. */
export function CardFooterRow({ footer }: { footer: CardFooter }) {
  return (
    <div
      className="pipeline-graph-footer"
      style={{
        height: CARD_FOOTER_HEIGHT,
        flexShrink: 0,
        boxSizing: "border-box",
        borderTop: `1px solid ${palette.border}`,
        padding: "0 10px",
        display: "flex",
        alignItems: "center",
        gap: 8,
      }}
    >
      <div style={{ flex: 1, minWidth: 0, display: "flex" }}>
        {footer.lead ? <FooterItem item={footer.lead} lead /> : null}
      </div>
      {footer.items.map((item, index) => (
        <FooterItem key={`${String(index)}:${item.label}`} item={item} />
      ))}
    </div>
  );
}
