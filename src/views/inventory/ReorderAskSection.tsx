// views/inventory/ReorderAskSection.tsx
//
// "Bring it back?": the reorder gate's ask pile (Fix 1). One row per style at a store, with Restock and One-time.
// Every sentence and decision is reorderGate.ts's; this only draws it.
//
// The ask route sends no picture (backend fix/reorder-gate, PR #327), so the row shows the style's initials where
// the picture would be. Adding `image_url` to the ask row server-side is the follow-up.

import { useState } from 'react';
import { Alert, Avatar, Box, Button, Paper, Stack, Tooltip, Typography } from '@mui/material';

import {
  ASK_PAGE_SIZE,
  ASK_TITLE,
  AskChoice,
  AskStyle,
  askBlurb,
  askCountLabel,
  askPage,
  askSentence,
  askSizesLine,
  showMoreLabel
} from './reorderGate';

/** Said when a row cannot be answered: the answer lives on the style, and this item has none. */
export const NO_STYLE_NOTE = 'This item has no style, so there is nowhere to keep your answer. Give it a style in the catalogue first.';

const initials = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join('') || '?';

export interface ReorderAskSectionProps {
  /** The rows still on screen (an answered style has already left). */
  styles: AskStyle[];
  loading: boolean;
  /** Says what failed; never reads as "nothing to ask". */
  problem: string | null;
  onAnswer: (style: AskStyle, choice: AskChoice) => void;
}

export default function ReorderAskSection({ styles, loading, problem, onAnswer }: ReorderAskSectionProps) {
  const [shown, setShown] = useState(0);
  const page = askPage(styles, shown);

  if (!loading && !problem && styles.length === 0) return null;

  return (
    <Paper variant="outlined" sx={{ p: 2 }} data-testid="reorder-ask-section">
      <Stack spacing={1.5}>
        <Box>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
            {ASK_TITLE}
            {styles.length > 0 && (
              <Typography component="span" variant="body2" color="text.secondary" sx={{ ml: 1 }}>
                {askCountLabel(styles.length)}
              </Typography>
            )}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {askBlurb(styles)}
          </Typography>
        </Box>

        {problem && <Alert severity="warning">{problem}</Alert>}

        {page.rows.map((style) => (
          <Stack
            key={style.key}
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1.5}
            alignItems={{ sm: 'center' }}
            sx={{ borderTop: 1, borderColor: 'divider', pt: 1.5 }}
            data-testid="reorder-ask-row"
          >
            <Avatar variant="rounded" sx={{ width: 48, height: 48, bgcolor: 'grey.100', color: 'text.secondary', fontSize: 16 }}>
              {initials(style.name)}
            </Avatar>
            <Box sx={{ flexGrow: 1, minWidth: 0 }}>
              <Typography variant="subtitle2">{style.name}</Typography>
              <Typography variant="caption" color="text.secondary" display="block">
                {[style.styleCode, style.locationName, askSizesLine(style.variants)].filter(Boolean).join(' · ')}
              </Typography>
              <Typography variant="body2" sx={{ mt: 0.5 }}>
                {askSentence(style)}
              </Typography>
            </Box>
            <Tooltip title={style.canAnswer ? '' : NO_STYLE_NOTE}>
              <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
                <Button size="small" variant="contained" disabled={!style.canAnswer} onClick={() => onAnswer(style, 'restock')}>
                  Restock
                </Button>
                <Button size="small" variant="outlined" disabled={!style.canAnswer} onClick={() => onAnswer(style, 'one_time')}>
                  One-time
                </Button>
              </Stack>
            </Tooltip>
          </Stack>
        ))}

        {page.more > 0 && (
          <Box>
            <Button size="small" onClick={() => setShown(page.rows.length + ASK_PAGE_SIZE)}>
              {showMoreLabel(page.more)}
            </Button>
          </Box>
        )}
      </Stack>
    </Paper>
  );
}
