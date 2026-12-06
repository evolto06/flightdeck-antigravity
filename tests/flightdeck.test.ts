import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  cardsFit,
  describeToolCall,
  fmtDuration,
  fmtTimer,
  kTokens,
  lanes,
  mergeActivityLog,
  parseParentTranscript,
  parseSubagentTranscript,
  prettyModel,
  redact,
  unquoteArg,
} from '../src/core.ts';

describe('Flightdeck formatting & redaction', () => {
  it('formats Gemini, Claude, and tier models cleanly', () => {
    assert.equal(prettyModel('gemini-4-carbon-medium'), 'Gemini 4 Carbon');
    assert.equal(prettyModel('gemini-4-hydrogen-tiered-high'), 'Gemini 4 Hydrogen');
    assert.equal(prettyModel('gemini-2.5-pro-preview-05-06'), 'Gemini 2.5 Pro');
    assert.equal(prettyModel('claude-sonnet-4-5-20250929'), 'Sonnet 4.5');
    assert.equal(prettyModel('flash'), 'Flash');
    assert.equal(prettyModel('inherit'), '—');
  });

  it('formats tokens and elapsed timers accurately', () => {
    assert.equal(kTokens(840), '840');
    assert.equal(kTokens(999.7), '1k');
    assert.equal(kTokens(13_178), '13k');
    assert.equal(kTokens(999_600), '1.0M');
    assert.equal(kTokens(1_450_000), '1.5M');
    assert.equal(fmtTimer(65_900), '1:05');
    assert.equal(fmtTimer(3_725_000), '1h02');
    assert.equal(fmtDuration(74_000), '1m14s');
  });

  it('masks secrets in commands, headers, URLs, env vars, and long tool calls', () => {
    assert.equal(redact('Authorization: Bearer sk-1234567890abcdef'), 'Authorization: Bearer •••');
    assert.equal(redact('"Authorization": "Basic dXNlcjpwYXNzd29yZA=="'), '"Authorization": "Basic •••"');
    assert.equal(redact('OPENAI_API_KEY="sk-proj-abcdefghijklmno" npm test'), 'OPENAI_API_KEY=••• npm test');
    assert.equal(redact('https://admin:supersecret@db.internal:5432/pkg@1.0.0'), 'https://admin:•••@db.internal:5432/pkg@1.0.0');
    const longCall = describeToolCall({
      name: 'run_command',
      args: {
        toolSummary: '"Deploy check with long prefix padding before the credential appears"',
        CommandLine: '"curl --token ghp_abcdefghijklmnopqrstuvwxyz123456 https://example.com"',
      },
    });
    assert.doesNotMatch(longCall, /ghp_/);
  });

  it('unquotes Antigravity JSON-quoted transcript args', () => {
    assert.equal(unquoteArg('"Codebase Researcher"'), 'Codebase Researcher');
    assert.equal(unquoteArg('"C:\\\\repo\\\\file.ts"'), 'C:\\repo\\file.ts');
    assert.equal(unquoteArg('plain'), 'plain');
  });
});

describe('Flightdeck card & swimlane layout geometry', () => {
  it('computes side-by-side card capacity from pane width', () => {
    assert.equal(cardsFit(280, 3), 1);
    assert.equal(cardsFit(460, 3), 2);
    assert.equal(cardsFit(720, 3), 3);
    assert.equal(cardsFit(1200, 3), 3);
  });

  it('places parallel subagents onto one shared time axis without overflowing at spawnedAt === now', () => {
    const geo = lanes(
      [
        { id: 'a', spawnedAt: 1_000, endedAt: 6_000 },
        { id: 'b', spawnedAt: 6_000, endedAt: null },
        { id: 'c', spawnedAt: 11_000, endedAt: null },
      ],
      11_000,
      100,
    );
    assert.equal(geo.length, 3);
    assert.deepEqual(geo[0], { id: 'a', before: 0, bar: 50, after: 50 });
    assert.deepEqual(geo[1], { id: 'b', before: 50, bar: 50, after: 0 });
    assert.deepEqual(geo[2], { id: 'c', before: 99, bar: 1, after: 0 });
  });
});

describe('Antigravity parent & subagent transcript parsing', () => {
  const parentId = '11111111-1111-4111-8111-111111111111';
  const subA = '22222222-2222-4222-8222-222222222222';
  const subB = '33333333-3333-4333-8333-333333333333';

  it('matches batch invoke_subagent calls 1-to-1 with GENERIC results and tracks send_message resumes', () => {
    const parentLines = [
      JSON.stringify({
        step_index: 0,
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: '2026-12-06T10:00:00Z',
        content: 'Audit auth and billing in parallel',
      }),
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-12-06T10:00:02Z',
        model: 'gemini-4-carbon-medium',
        tool_calls: [
          { name: 'update_focus', args: { focus: '"Delegating audits"' } },
          {
            name: 'invoke_subagent',
            args: {
              TypeName: '"research"',
              Role: '"Auth Auditor"',
              Model: '"flash"',
              Prompt: '"Inspect token validation with TOKEN=secret123456"',
            },
          },
          {
            name: 'invoke_subagent',
            args: {
              TypeName: '"browser"',
              Role: '"Billing UI Checker"',
              Model: '"flash"',
              Prompt: '"Verify checkout page"',
            },
          },
        ],
      }),
      JSON.stringify({ step_index: 2, type: 'GENERIC', status: 'DONE', content: 'OK' }),
      JSON.stringify({
        step_index: 3,
        type: 'GENERIC',
        status: 'DONE',
        content: `Completed At: 2026-12-06T10:00:05Z\nCreated the following subagent:\n{\n  "conversationId": "${subA}"\n}`,
      }),
      JSON.stringify({
        step_index: 4,
        type: 'GENERIC',
        status: 'DONE',
        content: `Completed At: 2026-12-06T10:00:06Z\nCreated the following subagent:\n{\n  "conversationId": "${subB}"\n}`,
      }),
      JSON.stringify({
        step_index: 5,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-12-06T10:01:00Z',
        model: 'gemini-4-carbon-medium',
        tool_calls: [
          {
            name: 'send_message',
            args: { Recipient: `"${subA}"`, Message: '"Also check refresh tokens"' },
          },
        ],
      }),
      JSON.stringify({
        step_index: 6,
        type: 'GENERIC',
        status: 'DONE',
        content: 'Completed At: 2026-12-06T10:01:01Z\nMessage sent.',
      }),
    ];

    const parsed = parseParentTranscript(parentLines);
    assert.equal(parsed.parentModel, 'gemini-4-carbon-medium');
    assert.equal(parsed.parentRunning, true);
    assert.equal(parsed.spawns.length, 2);

    const first = parsed.spawns[0]!;
    assert.equal(first.id, subA);
    assert.equal(first.role, 'Auth Auditor');
    assert.equal(first.type, 'research');
    assert.equal(first.prompt, 'Inspect token validation with TOKEN=•••');
    assert.equal(first.resumeTimes.length, 1);

    const second = parsed.spawns[1]!;
    assert.equal(second.id, subB);
    assert.equal(second.role, 'Billing UI Checker');
    assert.equal(second.type, 'browser');
  });

  it('aggregates subagent ctx, output tokens, tool errors, and send_message handback report', () => {
    const spawn = {
      id: subA,
      type: 'research',
      role: 'Auth Auditor',
      requestedModel: 'flash',
      prompt: 'Inspect auth module',
      spawnedAt: Date.parse('2026-12-06T10:00:05Z'),
      resumeTimes: [],
    };

    const childLines = [
      JSON.stringify({
        step_index: 0,
        type: 'SYSTEM_MESSAGE',
        status: 'DONE',
        created_at: '2026-12-06T10:00:05Z',
      }),
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-12-06T10:00:08Z',
        model: 'gemini-4-hydrogen-tiered-high',
        input_tokens: 9_000,
        cache_read_tokens: 1_000,
        output_tokens: 400,
        tool_calls: [
          { name: 'read_file', args: { Path: '"C:\\\\app\\\\src\\\\auth.ts"' } },
          { name: 'run_command', args: { CommandLine: '"npm test"', toolSummary: '"Run auth tests"' } },
        ],
      }),
      JSON.stringify({
        step_index: 2,
        type: 'GENERIC',
        status: 'DONE',
        created_at: '2026-12-06T10:00:09Z',
        content: 'file contents',
      }),
      JSON.stringify({
        step_index: 3,
        type: 'GENERIC',
        status: 'ERROR',
        created_at: '2026-12-06T10:00:12Z',
        error: 'exit code 1',
      }),
      JSON.stringify({
        step_index: 4,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-12-06T10:00:18Z',
        model: 'gemini-4-hydrogen-tiered-high',
        input_tokens: 3_500,
        cache_read_tokens: 10_000,
        output_tokens: 600,
        tool_calls: [
          {
            name: 'send_message',
            args: {
              Recipient: `"${parentId}"`,
              Message: '"**Summary**: Found expired JWT check in `src/auth.ts` line 42."',
            },
          },
        ],
      }),
      JSON.stringify({
        step_index: 5,
        type: 'GENERIC',
        status: 'DONE',
        created_at: '2026-12-06T10:00:19Z',
        content: 'OK',
      }),
      JSON.stringify({
        step_index: 6,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-12-06T10:00:20Z',
        model: 'gemini-4-hydrogen-tiered-high',
        input_tokens: 2_000,
        cache_read_tokens: 12_000,
        output_tokens: 50,
        tool_calls: [],
        content: 'Sent findings to coordinator.',
      }),
    ];

    const { card, events } = parseSubagentTranscript(spawn, childLines, parentId);
    assert.equal(card.status, 'done');
    assert.equal(card.model, 'gemini-4-hydrogen-tiered-high');
    assert.equal(card.steps, 3);
    assert.equal(card.ctx, 14_000);
    assert.equal(card.out, 1_050);
    assert.equal(card.tools.length, 2);
    assert.equal(card.tools[0]?.isError, false);
    assert.equal(card.tools[1]?.isError, true);
    assert.match(card.answer, /Summary: Found expired JWT check/);

    const merged = mergeActivityLog([events], []);
    assert.equal(merged.length, 3);
    assert.equal(merged[0]?.text, 'spawned · research');
    assert.equal(merged[1]?.kind, 'error');
    assert.equal(merged[2]?.text, 'done · 15s');
  });
});
