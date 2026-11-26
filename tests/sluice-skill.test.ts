import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const dir = join(import.meta.dir, "..", "skills", "sluice");
const SKILL = readFileSync(join(dir, "SKILL.md"), "utf8");
const DEEP = readFileSync(join(dir, "references", "deep-channel.md"), "utf8");

/**
 * The body of a `## <heading>` section, up to the next `## ` heading. Headings
 * inside a fenced block are content, not boundaries: the plan skeleton carries a
 * literal `## Ground Rules` line.
 */
function section(md: string, heading: string): string {
	const lines = md.split("\n");
	const out: string[] = [];
	let fenced = false;
	let inside = false;
	for (const line of lines) {
		if (line.startsWith("```")) fenced = !fenced;
		if (!fenced && line.startsWith("## ")) {
			if (inside) break;
			inside = line.slice(3).trim() === heading;
			if (inside) continue;
		}
		if (inside) out.push(line);
	}
	if (!inside && out.length === 0) throw new Error(`no "## ${heading}" section`);
	return out.join("\n");
}

function fencedBlocks(md: string): string[] {
	return [...md.matchAll(/```[a-z]*\n([\s\S]*?)```/g)].map((m) => (m[1] ?? "").trim());
}

describe("sluice deep channel", () => {
	const deep = section(SKILL, "Deep channel");

	// A run reaches the plan days and a context window after routing. The pointer to
	// the reference has to precede the instructions that assume it was followed, or a
	// plan gets written from this page alone.
	test("points at references/deep-channel.md before instructing on plan contents", () => {
		const pointer = deep.indexOf("references/deep-channel.md");
		expect(pointer).toBeGreaterThan(-1);

		for (const later of ["Order the plan", "Pre-flight"]) {
			const at = deep.indexOf(later);
			expect(at).toBeGreaterThan(-1);
			expect(pointer).toBeLessThan(at);
		}
	});

	// Carrying the skeleton here means a plan written without the reference still
	// comes out as a plan rather than as prose with a sequencing paragraph.
	test("carries the plan skeleton, identical to the reference's", () => {
		const canonical = fencedBlocks(DEEP).find((b) => b.startsWith("# Plan:"));
		expect(canonical).toBeDefined();
		expect(fencedBlocks(deep)).toContain(canonical as string);
	});

	test("the skeleton names every field dispatch derives from", () => {
		const skeleton = fencedBlocks(deep).find((b) => b.startsWith("# Plan:")) ?? "";
		for (const field of ["Ground Rules", "Contract", "Needs", "Offers", "Touches", "Flips", "Review", "Effort"]) {
			expect(skeleton).toContain(field);
		}
	});
});

// Pre-flight shares the plan's stop, so a bare "yes" is indistinguishable from an
// answer to questions never asked. What separates them is whether the answers got
// written down, which makes the run record the thing that discharges pre-flight.
describe("sluice pre-flight", () => {
	test("the router says where pre-flight's answers land", () => {
		// The passage from the pre-flight paragraph to the end of the section, so the
		// gate may sit in its own paragraph rather than be crammed into that one.
		const paras = section(SKILL, "Deep channel").split("\n\n");
		const at = paras.findIndex((p) => p.startsWith("Pre-flight"));
		expect(at).toBeGreaterThan(-1);
		expect(paras.slice(at).join("\n\n")).toContain("run record");
	});

	test("the reference gates Task 1 on the record, not on approval", () => {
		const preflight = section(DEEP, "Pre-flight");
		expect(preflight).toContain("run record");
		expect(preflight).toContain("Task 1");
	});

	test("the run record claims pre-flight's answers as its own first rows", () => {
		expect(section(DEEP, "The run record")).toContain("pre-flight");
	});

	// The answers land in run.json and the reasons in the record, so the gate names
	// both. Named as one file, whichever half a reader pictures is the half that
	// gets written, and the other is the one nobody notices is missing.
	test("the gate names the command that records the answers", () => {
		expect(section(DEEP, "Pre-flight")).toContain("status.sh preflight");
	});
});

// A run visible only to the session running it cannot be redirected, which is the
// same argument the channel announcement makes. run.json is what carries it past
// the announcement, so status has to have exactly one home.
describe("sluice run state", () => {
	const STATUS = readFileSync(join(dir, "references", "status.md"), "utf8");

	test("the router points at the state file and its reference", () => {
		const deep = section(SKILL, "Deep channel");
		expect(deep).toContain(".sluice/run.json");
		expect(deep).toContain("references/status.md");
	});

	test("the record section hands status to run.json and keeps the reasons", () => {
		const record = section(DEEP, "The run record");
		expect(record).toContain(".sluice/run.json");
		expect(record).toMatch(/no longer carries task rows/i);
		expect(record).toMatch(/reason/i);
	});

	test("the reference says status has one home, so the two cannot drift", () => {
		expect(STATUS).toMatch(/owns status/i);
		expect(STATUS).toMatch(/drift/i);
	});

	// A status bar renders on every keystroke and has nowhere to put an error, so
	// the silent-and-zero contract is the one property the caller depends on.
	test("the reference states the silent contract the statusline relies on", () => {
		expect(STATUS).toMatch(/silen(t|ce)/i);
		expect(STATUS).toMatch(/exits? 0/i);
	});
});

// The workspace answer settles where implementers run, which is not the same as
// whether any task may be dispatched. Left conflated, a controller-run answer reads
// as forbidding the one dispatch that would have paid: the task whose reading dwarfs
// its diff.
describe("sluice per-task dispatch", () => {
	/**
	 * The passage the workspace question's option text is written from: its lead
	 * paragraph through to the next bolded one, so the permission may sit in a
	 * paragraph of its own rather than be crammed into the first.
	 */
	function workspace(): string {
		const paras = section(DEEP, "Pre-flight").split("\n\n");
		const at = paras.findIndex((p) => p.startsWith("**Workspace"));
		expect(at).toBeGreaterThan(-1);
		const end = paras.findIndex((p, i) => i > at && p.startsWith("**"));
		return paras.slice(at, end === -1 ? undefined : end).join("\n\n");
	}

	test("the workspace question keeps per-task dispatch open under a shared tree", () => {
		const para = workspace();
		expect(para).toMatch(/dispatch/i);
		expect(para).toMatch(/single task|one task/i);
	});

	test("it separates where implementers run from whether dispatch is allowed", () => {
		expect(workspace()).toMatch(/not whether/i);
	});

	test("the escalation carries observable triggers rather than judgement", () => {
		const rules = section(DEEP, "Dispatch rules");
		expect(rules).toMatch(/survey/i);
		expect(rules).toMatch(/summarised/i);
	});

	test("a mid-run dispatch lands in the run record like the answers it departs from", () => {
		const rules = section(DEEP, "Dispatch rules");
		const bullet = rules.split("\n- ").find((b) => /single task/i.test(b));
		expect(bullet).toBeDefined();
		expect(bullet).toMatch(/run record/i);
	});
});

// "Stronger model" only means something against a baseline someone decided. With
// every dispatch inheriting the session's model and effort, a tier that escalates
// to a stronger one escalates to the same one, and reads as a safeguard that is
// not there. On this model effort is the cost lever, so the downshift is by effort.
describe("sluice effort routing", () => {
	test("no tier escalates to an unspecified stronger model or higher effort", () => {
		expect(DEEP).not.toMatch(/stronger[ -]model/i);
		// The rule itself says "no tier buys ... more effort", and the repo clash
		// that loses to it says the same words, so only an unnegated claim counts.
		const sentences = DEEP.replace(/\s+/g, " ").split(/(?<=[.!?])\s+/);
		const escalating = sentences.filter(
			(s) => /\b(higher|more)[ -]effort\b/i.test(s) && !/\bno tier\b|\bloses to\b/i.test(s),
		);
		expect(escalating).toEqual([]);
	});

	test("the skeleton carries the per-task Effort marker and not the Model one", () => {
		const skeleton = fencedBlocks(DEEP).find((b) => b.startsWith("# Plan:")) ?? "";
		expect(skeleton).toContain("**Effort:**");
		expect(skeleton).not.toContain("**Model:**");
	});

	// Triviality is fixed once the Contract and Touches are written, so the judgement
	// belongs to the plan. Left to the moment of dispatch, it is spent before the one
	// stop where the partner could have priced it.
	test("an unmarked task runs on the session's effort", () => {
		const bullet = section(DEEP, "Dispatch rules")
			.split("\n- ")
			.find((b) => /`Effort`/.test(b));
		expect(bullet).toBeDefined();
		expect(bullet).toMatch(/session/i);
	});

	// Claude's Agent tool takes a model and no effort, so an effort only reaches a
	// subagent there through an agent definition; Codex takes it on the call.
	// Naming both is what makes the mark do anything at dispatch.
	test("an Effort: low task is dispatched on each host's low-effort row", () => {
		const row = section(SKILL, "Hosts")
			.split("\n")
			.find((l) => l.startsWith("| Low effort"));
		expect(row).toBeDefined();
		expect(row).toContain("sluice-implementer-low");
		expect(row).toContain('reasoning_effort: "low"');
		expect(row).toContain('fork_turns: "none"');
	});

	test("the Effort: low dispatch rule points at the Hosts low-effort row", () => {
		const bullet = section(DEEP, "Dispatch rules")
			.split("\n- ")
			.find((b) => /Effort: low/.test(b));
		expect(bullet).toBeDefined();
		expect(bullet).toContain("low-effort row of the `## Hosts` table");
	});

	// Codex and the Antigravity controller cut with `git worktree add`, which
	// leaves the session where it was, so the rule has to say to work from the path.
	test("isolating the workspace follows the Hosts worktree row and works from a hand-cut path", () => {
		const bullet = section(DEEP, "Dispatch rules")
			.split("\n- ")
			.find((b) => b.startsWith("Isolate the workspace"));
		expect(bullet).toBeDefined();
		const flatBullet = (bullet as string).replace(/\s+/g, " ");
		expect(flatBullet).toContain("Worktree row of the `## Hosts` table");
		expect(flatBullet).toMatch(/where it is `git worktree add`, work from that path/i);
	});

	test("the Hosts table names each host's question tool", () => {
		const row = section(SKILL, "Hosts")
			.split("\n")
			.find((l) => l.startsWith("| Question tool"));
		expect(row).toBeDefined();
		expect(row).toContain("AskUserQuestion");
		expect(row).toContain("request_user_input");
		expect(row).toContain("ask_question");
	});

	// An eval run copied an open choice into the brief, let the implementer pick,
	// and left no trace of which answer the run took.
	test("a choice the plan leaves open is settled before dispatch and logged in the record", () => {
		const brief = section(DEEP, "The dispatch brief").replace(/\n/g, " ");
		const sentence = brief.split(/(?<=\.)\s+/).find((s) => /leaves open/.test(s));
		expect(sentence).toBeDefined();
		expect(sentence).toMatch(/before (the )?dispatch/);
		expect(sentence).toMatch(/the brief states/);
		expect(sentence).toMatch(/run record/);
	});

	test("review never runs below the effort that built the task", () => {
		const policy = section(DEEP, "Review policy").replace(/\n/g, " ");
		expect(policy).toMatch(/never runs below the effort/i);
	});

	test("the tasks tier 3 catches cannot be downshifted", () => {
		const rows = section(DEEP, "Review policy")
			.split("\n")
			.filter((l) => l.startsWith("| 3 |"));
		expect(rows).toHaveLength(2);
		for (const row of rows) expect(row).toMatch(/downshift/i);
	});

	test("pre-flight ratifies the plan's marks with the count in the question", () => {
		const paras = section(DEEP, "Pre-flight").split("\n\n");
		const at = paras.findIndex((p) => p.startsWith("**Effort"));
		expect(at).toBeGreaterThan(-1);
		expect(paras[at]).toMatch(/count/i);
	});

	test("the router names the effort question at the same stop", () => {
		const paras = section(SKILL, "Deep channel").split("\n\n");
		const at = paras.findIndex((p) => p.startsWith("Pre-flight"));
		expect(at).toBeGreaterThan(-1);
		expect(paras[at]).toMatch(/effort/i);
	});
});

// A repo can carry review tiering of its own, and the two schemes do not agree:
// a repo tier that promises a bigger model for the risky tasks contradicts the
// table here, which buys a dispatch and never a model or an effort. Loading both without a
// stated precedence leaves a run holding two schemes and no rule for choosing,
// so the reconciliation has to be written down on this side. It belongs here
// rather than in the repo's own file, which cannot be expected to know sluice
// exists.
describe("sluice precedence over a repo's own review tiering", () => {
	const policy = section(DEEP, "Review policy");

	test("the table says it governs where a repo carries its own tiering", () => {
		expect(policy).toMatch(/\brepo\b/i);
		expect(policy).toMatch(/governs|takes precedence/i);
	});

	// Precedence over the dispatch decision is not a claim over everything the
	// repo says. A repo rule this table has no equivalent for still stands, and
	// saying so is what stops the note reading as "ignore the repo".
	test("it keeps the repo rules this table has no equivalent for", () => {
		expect(policy).toMatch(/does not cover|no equivalent|nothing here|not covered/i);
	});

	// The existing effort rule is the thing most likely to be contradicted, so the
	// note has to resolve it rather than leave the reader to notice the clash.
	test("it resolves the effort claim rather than restating the tiers", () => {
		const para = policy
			.split(/\n\n/)
			.find((b) => /\brepo\b/i.test(b) && /governs|takes precedence/i.test(b));
		expect(para).toBeDefined();
		expect(para).toMatch(/effort/i);
	});
});

// The design stop exists because a plan written against the wrong design wastes a
// plan's worth of work. It is held by the skill's text rather than by a harness
// mode, so the text has to say what counts as approval and what does not.
describe("sluice design stop", () => {
	function stop(): string {
		return section(DEEP, "The design stop");
	}

	test("the router does not send the design stop through plan mode", () => {
		const deep = section(SKILL, "Deep channel");
		expect(deep).not.toMatch(/plan mode|PlanMode/);
	});

	test("the reference never routes the design through plan mode", () => {
		expect(DEEP).not.toMatch(/plan mode|PlanMode/);
	});

	// A design that lives only in a chat message is gone at the next compaction.
	test("the router writes the design to its spec file before ending the turn", () => {
		const deep = section(SKILL, "Deep channel");
		expect(deep).toMatch(/Write the design to its spec file before you end the turn/);
		expect(deep).toMatch(/compaction/);
	});

	test("the router holds edits outside the design file until explicit approval", () => {
		const deep = section(SKILL, "Deep channel").replace(/\n/g, " ");
		expect(deep).toMatch(/explicitly approves/);
		expect(deep).toMatch(/no edits outside that file/);
	});

	test("the router says questions, change requests, hooks and notifications are not approval", () => {
		const deep = section(SKILL, "Deep channel").replace(/\n/g, " ");
		expect(deep).toMatch(/raises questions or asks for changes is not approval/);
		expect(deep).toMatch(/hook message/);
		expect(deep).toMatch(/background notification/);
	});

	test("the reference writes the design to docs/specs before the turn ends", () => {
		const s = stop().replace(/\n/g, " ");
		expect(s).toMatch(/Write the design to `docs\/specs\/YYYY-MM-DD-<topic>\.md` before you end the turn/);
		expect(s).toMatch(/compaction/);
	});

	test("the reference says a hook message or notification is not approval", () => {
		const s = stop().replace(/\n/g, " ");
		expect(s).toMatch(/no edits outside the design file/);
		expect(s).toMatch(/hook message or a background notification is not approval/);
	});

	// One sign-off, two stops. Pre-flight wants three answers, and an approval is
	// not an answer, so collapsing them loses the questions entirely.
	test("it says pre-flight is not the stop the sign-off replaces", () => {
		const s = stop();
		expect(s).toMatch(/pre-flight/i);
		expect(s).toMatch(/answers?/i);
	});

	// An eval run asked where the shared counters should live before writing any
	// design, which is right when the design turns on it and nowhere is it said so.
	test("a fork only the partner can settle is asked before the design, once, with a recommendation", () => {
		const s = stop().replace(/\n/g, " ");
		const sentence = s.split(/(?<=\.)\s+/).find((x) => /\bfork\b/.test(x));
		expect(sentence).toBeDefined();
		expect(sentence).toMatch(/one question/);
		expect(sentence).toMatch(/recommendation/);
		expect(sentence).toMatch(/before (the design is written|writing the design)/);
	});
});

// Sessions on the same skill text went from asking through the tool to asking
// in lettered prose, because the text read either way: "as choices" fits a
// lettered list, and "a question tool does not end it for you" read as a reason
// to skip the tool. Naming the tool at each point the partner chooses removes
// the second reading.
describe("sluice asks its choices through the question tool", () => {
	const INTENT = readFileSync(join(dir, "references", "intent.md"), "utf8");
	const FINISH = readFileSync(join(dir, "references", "finish.md"), "utf8");

	function sentenceWith(md: string, word: RegExp): string {
		const flat = md.replace(/\n/g, " ");
		const found = flat.split(/(?<=\.)\s+/).find((x) => word.test(x));
		expect(found).toBeDefined();
		return found as string;
	}

	test("the router sends a choice for the partner through the tool, and a stop still ends the turn", () => {
		const route = section(SKILL, "Route first");
		expect(route).toContain("question tool");
		expect(route).toMatch(/end the turn/i);
	});

	test("agreeing intent asks through the tool", () => {
		const rule = section(SKILL, "The rules")
			.split("\n- ")
			.find((b) => b.startsWith("**Agree intent**"));
		expect(rule).toContain("question tool");
		expect(INTENT).toContain("question tool");
	});

	test("the router asks the design fork through the tool before the design", () => {
		const fork = sentenceWith(section(SKILL, "Deep channel"), /\bfork\b/);
		expect(fork).toContain("question tool");
		expect(fork).toMatch(/before the design/);
	});

	test("the router asks pre-flight through the tool", () => {
		expect(sentenceWith(section(SKILL, "Deep channel"), /^Ask them/)).toContain("question tool");
	});

	test("the reference asks pre-flight through the tool, then ends the turn on the answers", () => {
		const preflight = section(DEEP, "Pre-flight");
		expect(preflight).toContain("question tool");
		expect(preflight).toMatch(/end the turn/);
	});

	test("the reference names a lettered list in prose as the paragraph pre-flight rules out", () => {
		expect(sentenceWith(section(DEEP, "Pre-flight"), /lettered/)).toMatch(/paragraph/);
	});

	test("the reference says what pre-flight does where there is no question tool", () => {
		expect(section(DEEP, "Pre-flight")).toMatch(/no question tool|without (the|a) question tool/i);
	});

	test("finish offers its three options through the tool", () => {
		expect(sentenceWith(FINISH, /three options/)).toContain("question tool");
	});
});

// A repo that mandates its own process rules this router out, and the only
// place that mandate is found is the repo's own instructions. An eval run
// announced a channel first and had to take it back.
describe("sluice reads the repo before routing", () => {
	test("the router reads the repo's own instructions before naming a channel", () => {
		const route = section(SKILL, "Route first").replace(/\n/g, " ");
		expect(route).toMatch(/repo's own instructions/);
		expect(route).toMatch(/before (you )?nam(e|ing) a channel/);
	});
});

// A dispatched agent shows in the harness's task panel under whatever label the
// dispatch gave it. Labelled by task, the panel reads as the plan; labelled
// anything else, it reads as a row of anonymous agents.
describe("sluice dispatch labels", () => {
	test("the dispatch rules fix the label to the task", () => {
		const rules = section(DEEP, "Dispatch rules");
		expect(rules).toMatch(/label/i);
		expect(rules).toMatch(/T<n>|T\d/);
	});
});

// The validator carries the checkable half of this file, so the file has to say
// so where the plan gets written rather than in a footnote nobody reaches.
describe("sluice plan validation", () => {
	test("the plan format section points at the validator", () => {
		expect(section(DEEP, "Plan format")).toContain("plan.sh validate");
	});

	test("the run record section points at the importer that seeds it", () => {
		expect(section(DEEP, "The run record")).toContain("plan.sh import");
	});
});

// The two references have to agree on how task rows get seeded. A model reading
// only the one SKILL.md points at for run state would never learn the importer
// exists, and would type a command per task.
describe("sluice references agree on seeding", () => {
	const STATUS = readFileSync(join(dir, "references", "status.md"), "utf8");

	test("status.md points at the importer rather than a command per task", () => {
		expect(STATUS).toContain("plan.sh import");
	});

	test("it says what re-importing does to a row already recorded", () => {
		expect(STATUS).toMatch(/re-?import/i);
	});

	// A bare reference path is idiomatic at the end of the sentence it belongs to,
	// including where that sentence wraps and leaves the path indented under its
	// own bullet. At column zero it is not a wrap: it reads as a truncated edit
	// and gives no instruction, which is the shape being ruled out here.
	test("no reference path stands alone at paragraph level", () => {
		for (const [name, body] of [["SKILL.md", SKILL], ["status.md", STATUS], ["deep-channel.md", DEEP]] as const) {
			const dangling = body.split("\n").filter((l) => /^`references\/[a-z-]+\.md`\s*$/.test(l));
			expect(dangling, `${name} has a reference path alone at column zero`).toEqual([]);
		}
	});
});

// deep-channel.md is the file SKILL.md mandates before a plan is written, so a
// mechanism it does not mention is a mechanism the plan author never uses.
describe("sluice review debt is reachable from the plan author's file", () => {
	test("the record section says import seeds the tiers too", () => {
		expect(section(DEEP, "The run record")).toMatch(/tier/i);
	});

	test("the review policy names how a completed review gets marked", () => {
		expect(section(DEEP, "Review policy")).toContain("--reviewed");
	});

	// The counter only means something if the marking happens; unmarked, it sits
	// permanently non-zero and stops being a signal at all.
	test("it says what the debt count is for", () => {
		expect(section(DEEP, "Review policy")).toMatch(/outstanding|debt|unreviewed/i);
	});

	// As a statusline's last command, `[ -n "$x" ] && printf ...` exits 1 on every
	// render with no run, which is the common case.
	test("the statusline snippet does not end on a bare && test", () => {
		const STATUS = readFileSync(join(dir, "references", "status.md"), "utf8");
		const fenced = fencedBlocks(STATUS).filter((b) => b.includes("sluice_line"));
		expect(fenced.length).toBeGreaterThan(0);
		for (const block of fenced) {
			expect(block).not.toMatch(/^\[\s*-n\s*"\$sluice_line"\s*\]\s*&&/m);
		}
	});
});

// Every line in test-first.md argues for another test and nothing in it argues
// against one. A rule that guards only the skipping direction prices ceremony at
// zero, so the cases it never reaches are the ones written to look diligent.
describe("sluice test-first prices a test before it is written", () => {
	const TF = readFileSync(join(dir, "references", "test-first.md"), "utf8");
	// Prose wraps at 79 columns, so a phrase these tests pin can straddle two
	// lines. Wrapping is formatting; matching on it would fail a reflow that
	// changed no rule.
	const flat = TF.replace(/\n/g, " ");
	const paras = TF.split("\n\n").map((para) => para.replace(/\n/g, " "));

	test("failing the red-change question ends in no test, not a weaker one", () => {
		const gate = paras.find((p) => /would turn it red/.test(p));
		expect(gate).toBeDefined();
		expect(gate).toMatch(/no test/i);
	});

	test("a change something else already rejects does not earn a test", () => {
		expect(flat).toMatch(/type checker|compiler|linter/i);
	});

	test("the skip decision is a criterion rather than a closed list", () => {
		expect(flat).not.toMatch(/list as closed|closed list/i);
	});

	test("a skipped test is named where the partner reads it", () => {
		const skip = paras.find((p) => /generated|scaffold/i.test(p));
		expect(skip).toBeDefined();
		expect(skip).toMatch(/reply|report/i);
	});

	test("expected values never come from the code under test", () => {
		expect(flat).toMatch(/code under test/);
		expect(flat).toMatch(/bless|snapshot/i);
	});

	test("it names the shapes that are not worth a test", () => {
		for (const shape of ["getter", "constant", "framework"]) {
			expect(flat.toLowerCase()).toContain(shape);
		}
	});

	test("coverage is not a target", () => {
		expect(flat).toMatch(/coverage/i);
		expect(flat).toMatch(/not a target|never a target/i);
	});

	test("a test goes when its behaviour goes, and never because it is red", () => {
		const removal = paras.find((p) => /^\*{0,2}A test goes/.test(p));
		expect(removal).toBeDefined();
		expect(removal).toMatch(/red|failing/i);
	});

	test("it carries a friction line in each direction", () => {
		expect(flat).toMatch(/friction lines/);
		const quoted = [...flat.matchAll(/"([^"]+)"/g)].map((m) => m[1] as string);
		expect(quoted.some((q) => /skip straight to the code/.test(q))).toBe(true);
		expect(quoted.some((q) => /to be safe|just in case/.test(q))).toBe(true);
	});

	// Measured on three repos (2026-11): agents padded suites with tests that
	// re-checked an existing test's input partition, inputs the code never told
	// apart, and a shared check's whole table re-run through each new caller.
	test("an existing test on the same partition is extended, not joined", () => {
		const search = paras.find((p) => /search the existing tests/i.test(p));
		expect(search).toBeDefined();
		expect(search).toMatch(/extend|row/i);
	});

	test("inputs the code does not branch on are one test", () => {
		expect(flat).toMatch(/does not branch on are one test/);
	});

	test("a shared check is tested in full at its owner, and once per caller for wiring", () => {
		const owner = paras.find((p) => /owns? the rule|rule .* owns/i.test(p));
		expect(owner).toBeDefined();
		expect(owner).toMatch(/wired/i);
	});

	test("the router's test-first line names the padding direction too", () => {
		const bullet = section(SKILL, "The rules")
			.split("\n- ")
			.find((b) => /\*\*Test first/.test(b));
		expect(bullet).toBeDefined();
		expect(bullet).toMatch(/no plausible change|not one you owe|guards nothing/i);
	});
});

// Tier 0 buys a task out of a review dispatch on the strength of "tests exist and
// pass". A test written to satisfy that clause costs less than the review it
// avoids, so the table pays for exactly the ceremony test-first.md rules out.
describe("sluice tier 0 cannot be bought with a token test", () => {
	const policy = section(DEEP, "Review policy");

	test("the tier 0 row names the standard its tests must meet", () => {
		const row = policy.split("\n").find((l) => l.startsWith("| 0 |"));
		expect(row).toBeDefined();
		expect(row).toMatch(/test-first/);
	});

	test("a test written only to earn the row leaves the task at its real tier", () => {
		const para = policy.split("\n\n").find((p) => p.startsWith("**A test written"));
		expect(para).toBeDefined();
		expect(para).toMatch(/tier 2/);
	});
});

const FINISH = readFileSync(join(dir, "references", "finish.md"), "utf8");
const STATUS = readFileSync(join(dir, "references", "status.md"), "utf8");

// An implementer never loads the skill, so every rule it has to obey reaches it
// through the brief or not at all.
describe("sluice dispatch brief", () => {
	test("the reference names what the brief carries", () => {
		const brief = section(DEEP, "The dispatch brief");
		expect(brief).toMatch(/Ground Rules/);
		expect(brief).toMatch(/test/i);
		expect(brief).toMatch(/git add -A/);
		expect(brief).toMatch(/SHA/);
		expect(brief).toMatch(/\.sluice/);
	});

	test("the dispatch rule points at the brief rather than sending the task text alone", () => {
		const rules = section(DEEP, "Dispatch rules");
		expect(rules).not.toMatch(/that task's text and nothing else/);
		expect(rules).toMatch(/brief/i);
	});
});

// `review` existed in the script and nowhere in the prose, and two files
// disagreed on who flips a row. One home for each.
describe("sluice row lifecycle", () => {
	test("the dispatch rules say when a row is in review and who writes it", () => {
		const rules = section(DEEP, "Dispatch rules");
		expect(rules).toMatch(/`review`/);
		expect(rules).toMatch(/implementer reports/i);
	});

	test("the state reference no longer has implementers flipping rows", () => {
		expect(STATUS).not.toMatch(/flip made by an implementer/);
		expect(STATUS).toMatch(/controller writes every row/i);
	});

	test("the base is defaulted at the active flip, in both files", () => {
		expect(section(DEEP, "Review policy")).toMatch(/HEAD of\s+the tree/);
		expect(STATUS).toMatch(/no `--base` takes the HEAD/);
	});
});

// The run had a start and no end: nothing said `close`, so the last run sat
// live for three weeks at 0/9.
describe("sluice run lifecycle", () => {
	test("finish owns the handback message and the close", () => {
		const handback = section(FINISH, "The handback message");
		expect(handback).toMatch(/run-stats\.sh/);
		expect(handback).toMatch(/status\.sh show/);
		expect(handback).toMatch(/status\.sh close/);
		expect(handback).toMatch(/final review/i);
	});

	test("the final review is placed before finish and marked with final", () => {
		const final = section(DEEP, "The final review");
		expect(final).toMatch(/before `references\/finish\.md`/);
		expect(final).toMatch(/status\.sh final/);
	});

	test("the router names the end of the run", () => {
		const deep = section(SKILL, "Deep channel");
		expect(deep).toMatch(/status\.sh close/);
		expect(deep).toMatch(/status\.sh final/);
	});

	test("the state reference describes the session-start hook", () => {
		expect(section(STATUS, "On session start")).toMatch(/session-start\.sh/);
	});
});

// The meter finds the run by the announcement, so the one part of its wording
// that is fixed has to be said where the announcement is written.
describe("sluice announcement", () => {
	test("the router fixes the words the meter keys on", () => {
		expect(section(SKILL, "Route first")).toMatch(/<channel> channel/);
	});

	// Prose between tool calls can land in a thinking block and leave no literal
	// words in the transcript; a tool input is stored as written.
	test("the router has the route call run in the same message as the announcement", () => {
		const route = section(SKILL, "Route first").replace(/\n/g, " ");
		expect(route).toContain("status.sh route <channel>");
		expect(route).toMatch(/same message/i);
	});

	test("escalating is another route call", () => {
		expect(section(SKILL, "Changing channel")).toContain("status.sh route");
	});
});

// A run opened in the main tree before the worktree exists blocks every later
// session's init there. The order has to be said where the stop is described.
describe("sluice run opens in the working tree", () => {
	test("the run record section puts init after pre-flight and inside the worktree", () => {
		const record = section(DEEP, "The run record");
		expect(record).toMatch(/after pre-flight/);
		expect(record).toMatch(/move --to/);
	});

	test("pre-flight names the order: worktree, then init, then commit there", () => {
		const pre = section(DEEP, "Pre-flight");
		expect(pre).toMatch(/cut the worktree\s+first/i);
		expect(pre).toMatch(/rather than on master/);
	});

	test("the router says the files open inside the worktree", () => {
		expect(section(SKILL, "Deep channel")).toMatch(/inside the worktree/);
	});

	test("the design stop defers the run and record to after pre-flight", () => {
		const stop = section(DEEP, "The design stop");
		expect(stop).toMatch(/open after pre-flight/);
	});

	test("the order carries the design and plan into the worktree before import", () => {
		const pre = section(DEEP, "Pre-flight");
		expect(pre).toMatch(/fresh\s+worktree/i);
		expect(pre).toMatch(/mkdir -p/);
		expect(pre).toMatch(/mv docs\/specs\//);
		expect(pre).toMatch(/mv docs\/plans\//);
	});
});

// A message with no tool call ends the turn, and a live run handed back with
// nothing to decide is how an overnight run dies half way.
describe("sluice never ends a turn mid-run", () => {
	test("the dispatch rules say announcements ride with the dispatch", () => {
		const rules = section(DEEP, "Dispatch rules");
		expect(rules).toMatch(/never ends a turn/i);
		expect(rules).toMatch(/same message/i);
		expect(rules).toMatch(/pause --reason/);
	});

	test("the state reference describes the stop guard", () => {
		const guard = section(STATUS, "On stopping");
		expect(guard).toMatch(/stop-guard\.sh/);
		expect(guard).toMatch(/blocked/);
		expect(guard).toMatch(/pause/);
	});

	test("the router names the guard", () => {
		expect(section(SKILL, "Deep channel")).toMatch(/Stop hook|stop guard/i);
	});

	test("the router's Stop hook paragraph points at the early stops", () => {
		const para = section(SKILL, "Deep channel")
			.split("\n\n")
			.find((p) => /Stop hook/.test(p));
		expect(para).toBeDefined();
		expect(para).toMatch(/early stops/i);
	});

	// Each early stop has to be named to be caught: a summary alone reads as a
	// report, not as a turn that ended with work left.
	test("the never-ends-a-turn rule names the four early stops", () => {
		const bullet = section(DEEP, "Dispatch rules")
			.split("\n- ")
			.find((b) => /never ends a turn/i.test(b));
		expect(bullet).toBeDefined();
		const flat = (bullet as string).replace(/\s+/g, " ");
		expect(flat).toMatch(/announces the next step/i);
		expect(flat).toMatch(/offer to carry on/i);
		expect(flat).toMatch(/decisions none of which blocks/i);
		expect(flat).toMatch(/turn has been long/i);
		expect(flat).toMatch(/milestone/i);
	});

	test("the never-ends-a-turn rule names the stops that are wanted", () => {
		const bullet = section(DEEP, "Dispatch rules")
			.split("\n- ")
			.find((b) => /never ends a turn/i.test(b));
		expect(bullet).toBeDefined();
		const flat = (bullet as string).replace(/\s+/g, " ");
		const ends = flat.split(/(?<=\.)\s+/).find((s) => /^The turns that do end/.test(s));
		expect(ends).toBeDefined();
		expect(ends).toMatch(/two stops/);
		expect(ends).toMatch(/`blocked`/);
		expect(ends).toMatch(/a pause recorded with its reason/);
		expect(ends).toMatch(/handback/);
	});

	// The Stop hook lets a turn end while a task is `active` or `review`, so the
	// wait on a dispatched agent is a wanted stop and needs no pause.
	test("the never-ends-a-turn rule counts waiting on a dispatched agent as a stop that is wanted", () => {
		const bullet = section(DEEP, "Dispatch rules")
			.split("\n- ")
			.find((b) => /never ends a turn/i.test(b));
		expect(bullet).toBeDefined();
		const flat = (bullet as string).replace(/\s+/g, " ");
		const ends = flat.split(/(?<=\.)\s+/).find((s) => /^The turns that do end/.test(s));
		expect(ends).toBeDefined();
		expect(ends).toMatch(/waiting on a dispatched (agent|implementer or reviewer)/i);
	});

	test("the never-ends-a-turn rule flips the row `active` at the dispatch and not before", () => {
		const bullet = section(DEEP, "Dispatch rules")
			.split("\n- ")
			.find((b) => /never ends a turn/i.test(b));
		expect(bullet).toBeDefined();
		const flat = (bullet as string).replace(/\s+/g, " ");
		expect(flat).toMatch(/`active` at the dispatch,? (and )?not before/i);
	});

	test("the router's Stop hook paragraph lets a turn end while a task is `active` or in `review`", () => {
		const para = section(SKILL, "Deep channel")
			.split("\n\n")
			.find((p) => /Stop hook/.test(p));
		expect(para).toBeDefined();
		const flat = (para as string).replace(/\s+/g, " ");
		expect(flat).toMatch(/no task `active` or in `review`/);
	});

	// A row left `active` or `review` after its agent is back reads to the Stop
	// hook as an agent still running, which lets a stall through.
	test("the run-state rows are flipped in the message that reads the agent's report", () => {
		const bullet = section(DEEP, "Dispatch rules")
			.split("\n- ")
			.find((b) => /One row per task/.test(b));
		expect(bullet).toBeDefined();
		const flat = (bullet as string).replace(/\s+/g, " ");
		expect(flat).toMatch(/same message that reads the agent's report/);
		expect(flat).toMatch(/lets a stall through/);
	});

	test("the never-ends-a-turn rule pauses for a question about a dispatch, not for a wait on one", () => {
		const bullet = section(DEEP, "Dispatch rules")
			.split("\n- ")
			.find((b) => /never ends a turn/i.test(b));
		expect(bullet).toBeDefined();
		const flat = (bullet as string).replace(/\s+/g, " ");
		expect(flat).not.toMatch(/request for a dispatch/);
		expect(flat).toMatch(/question to your partner about a dispatch/);
	});
});

// Each channel's gate is one line in the router, and the reference behind it
// is read only on friction. So what triggers a gate, and where in the run it
// sits, has to be on the line itself or it is not read at the moment it applies.
describe("sluice verification gates in the router", () => {
	function rule(lead: RegExp): string {
		const found = section(SKILL, "The rules")
			.split("\n- ")
			.find((b) => lead.test(b));
		expect(found).toBeDefined();
		return (found as string).replace(/\n\s*/g, " ");
	}

	test("the verify rule names the recorded check", () => {
		expect(rule(/^\*\*Verify\*\*/)).toContain("status.sh verify --");
	});

	test("the main hunt fires on a checkable claim in the agreed intent", () => {
		const hunt = rule(/^\*\*Hunt\*\* in `main`/);
		expect(hunt).toMatch(/bug-hunter/);
		expect(hunt).toMatch(/checkable claim/);
	});

	// bug-hunter writes its report into the tree, untracked, and the digest
	// counts untracked content, so a check recorded before the hunt is stale at
	// the handback even when the hunt found nothing.
	test("the main hunt line puts the recorded check after the hunt", () => {
		const hunt = rule(/^\*\*Hunt\*\* in `main`/);
		const at = hunt.indexOf("status.sh verify");
		expect(at).toBeGreaterThan(hunt.indexOf("bug-hunter"));
		expect(hunt).toMatch(/last/);
	});

	test("the deep hunt comes after the flip and before the final review", () => {
		const hunt = rule(/^\*\*Hunt\*\* in `deep`/);
		expect(hunt).toMatch(/after the flip/);
		expect(hunt).toMatch(/before the final review/);
	});
});

// The router's gate lines point here, and these files are read on friction, so
// each one has to carry the part of its gate the router line leaves out.
describe("sluice verification gates in the references", () => {
	const VERIFY = readFileSync(join(dir, "references", "verify.md"), "utf8");
	const REVIEW = readFileSync(join(dir, "references", "review.md"), "utf8");

	test("verify.md names the recorded check and the --none escape", () => {
		expect(VERIFY).toContain("status.sh verify -- <cmd>");
		expect(VERIFY).toContain('--none "<reason>"');
	});

	test("review.md says a missing bug-hunter at the announcement and again at the merge", () => {
		const para = REVIEW.split("\n\n")
			.map((p) => p.replace(/\s+/g, " "))
			.find((p) => /bug-hunter/.test(p) && /not installed/.test(p));
		expect(para).toBeDefined();
		expect(para).toMatch(/announcement/);
		expect(para).toMatch(/merge/);
	});

	test("review.md's hunt section records the check last, after the hunt and any fix", () => {
		const hunt = section(REVIEW, "The hunt in `main`").replace(/\s+/g, " ");
		expect(hunt).toContain("status.sh verify");
		expect(hunt).toMatch(/after the hunt and any fix/);
	});

	test("deep-channel.md puts the hunt section before the final review section", () => {
		const hunt = DEEP.indexOf("\n## The hunt\n");
		const final = DEEP.indexOf("\n## The final review\n");
		expect(hunt).toBeGreaterThan(-1);
		expect(final).toBeGreaterThan(-1);
		expect(hunt).toBeLessThan(final);
	});

	test("finish.md stops on an open proven bug before the three options", () => {
		const flat = FINISH.replace(/\s+/g, " ");
		const stop = flat.indexOf("proven bug");
		const options = flat.indexOf("put exactly three options");
		expect(stop).toBeGreaterThan(-1);
		expect(stop).toBeLessThan(options);
	});
});

// A design drafted before anyone read the repo reinvents what an earlier spec
// already settled, and "anything you can settle from the repo" is empty until
// the repo has been read. The ground is that read, and it comes before the walk.
describe("sluice deep designs read the ground first", () => {
	const flat = (s: string) => s.replace(/\s+/g, " ");

	test("the router's Deep channel names the ground before the trace", () => {
		const deep = section(SKILL, "Deep channel");
		const ground = deep.indexOf("## The ground");
		const trace = deep.indexOf("## Trace");
		expect(ground).toBeGreaterThan(-1);
		expect(trace).toBeGreaterThan(-1);
		expect(ground).toBeLessThan(trace);
	});

	test("the reference puts the ground section before the trace section", () => {
		const ground = DEEP.indexOf("\n## The ground\n");
		const trace = DEEP.indexOf("\n## The trace\n");
		expect(ground).toBeGreaterThan(-1);
		expect(ground).toBeLessThan(trace);
	});

	test("the ground asks for prior designs, the code beside the path and stated constraints", () => {
		const ground = flat(section(DEEP, "The ground"));
		expect(ground).toMatch(/prior designs/i);
		expect(ground).toMatch(/the code beside the path/i);
		expect(ground).toMatch(/stated constraints/i);
	});

	test("the ground is read by a read-only dispatch, with the controller's own read as the fallback", () => {
		const ground = flat(section(DEEP, "The ground"));
		expect(ground).toMatch(/read-only/);
		expect(ground).toContain("explorer");
		expect(ground).toMatch(/your own read|read (the repo|it) yourself/);
	});

	test("the ground's findings land in the spec's Context, one line each with a path", () => {
		const ground = flat(section(DEEP, "The ground"));
		expect(ground).toContain("`## Context`");
		expect(ground).toMatch(/one line (per|each)/);
	});

	test("the trace's ordering sentence puts the walk after the ground and before the fork", () => {
		const trace = flat(section(DEEP, "The trace"));
		const sentence = trace.split(/(?<=\.)\s+/).find((s) => /^Walking/.test(s)) ?? "";
		const after = sentence.indexOf("after the ground");
		const before = sentence.indexOf("before the fork");
		expect(after).toBeGreaterThan(-1);
		expect(after).toBeLessThan(before);
	});

	test("the router reads the ground before any fork question is asked", () => {
		const paras = section(SKILL, "Deep channel").split("\n\n").map((p) => p.replace(/\s+/g, " "));
		const ground = paras.findIndex((p) => p.includes("## The ground"));
		const fork = paras.findIndex((p) => /\bfork\b/.test(p) && p.includes("question tool"));
		expect(ground).toBeGreaterThan(-1);
		expect(ground < fork || /before any fork question/.test(paras[ground] as string)).toBe(true);
	});
});

// The intent check reads the spec's own map of asks to decisions, so the spec
// has to have that shape before anything can check it.
describe("sluice deep specs carry an intent map", () => {
	test("the reference carries a spec skeleton with its sections in order", () => {
		const skeleton = fencedBlocks(DEEP).find((b) => b.startsWith("# Design:"));
		expect(skeleton).toBeDefined();
		const lines = (skeleton as string).split("\n");
		const order = ["## Intent", "## Context", "## Decisions", "### D1.", "## Out of scope", "## Trace"];
		const at = order.map((h) => lines.findIndex((l) => l.startsWith(h)));
		for (const i of at) expect(i).toBeGreaterThan(-1);
		expect([...at].sort((a, b) => a - b)).toEqual(at);
	});

	test("the spec skeleton sits before the trace section", () => {
		const skeleton = DEEP.indexOf("# Design: <topic>");
		expect(skeleton).toBeGreaterThan(-1);
		expect(skeleton).toBeLessThan(DEEP.indexOf("\n## The trace\n"));
	});

	test("it says why Out of scope is not a numbered decision", () => {
		const flat = DEEP.replace(/\s+/g, " ");
		const sentence = flat
			.split(/(?<=\.)\s+/)
			.find((s) => /Out of scope/.test(s) && /(never|not) a numbered decision/.test(s));
		expect(sentence).toBeDefined();
		expect(sentence).toMatch(/task builds/);
	});
});

// A spec can mention every ask and deliver none of them, and a plan can cite
// every decision and build half of one. A fresh reader catches what the author
// reads past, so each check is a dispatch at the stop it guards.
describe("sluice alignment checks", () => {
	const checks = () => section(DEEP, "The alignment checks").replace(/\s+/g, " ");

	test("the alignment checks section follows the trace", () => {
		const at = DEEP.indexOf("\n## The alignment checks\n");
		expect(at).toBeGreaterThan(DEEP.indexOf("\n## The trace\n"));
	});

	test("the intent check runs before sign-off and reads the spec's Intent", () => {
		const s = checks();
		const sentence = s.split(/(?<=\.)\s+/).find((x) => /intent check runs/i.test(x)) ?? "";
		expect(sentence).toMatch(/before (the )?sign-off/);
		expect(s).toContain("`## Intent`");
	});

	// The design is written to its spec file before sign-off, so that file is the
	// one the checker reads.
	test("the intent check is sent the spec file's path", () => {
		const sentence = checks().split(/(?<=\.)\s+/).find((x) => /^Send it/.test(x)) ?? "";
		expect(sentence).toMatch(/spec file's path/);
	});

	// The spec is signed before the plan check runs, so its fixes go in the plan.
	test("each check's agreed findings are fixed in what that check read", () => {
		const sentence = checks().split(/(?<=\.)\s+/).find((x) => /agree with/.test(x)) ?? "";
		expect(sentence).toMatch(/in the draft for the intent check/);
		expect(sentence).toMatch(/in the plan for the plan check/);
	});

	test("the plan check runs after plan.sh validate and before pre-flight, with the spec and plan paths", () => {
		const s = checks();
		const sentence =
			s.split(/(?<=\.)\s+/).find((x) => /plan check/.test(x) && /plan\.sh validate/.test(x)) ?? "";
		expect(sentence).toMatch(/before pre-flight/);
		expect(s).toMatch(/spec and plan paths|paths of the spec and the plan/);
	});

	test("the checker is never downshifted", () => {
		expect(checks()).toMatch(/never downshifted/);
	});

	test("the sign-off message reports the intent check's finding count and how many were fixed", () => {
		const sentence =
			checks()
				.split(/(?<=\.)\s+/)
				.find((x) => /sign-off message/.test(x) && /how many/.test(x)) ?? "";
		expect(sentence).toMatch(/findings/);
		expect(sentence).toMatch(/fixed/);
	});

	test("disputed findings go into the stop's message one line each", () => {
		const sentence = checks().split(/(?<=\.)\s+/).find((x) => /disputes?/.test(x)) ?? "";
		expect(sentence).toMatch(/message/);
		expect(sentence).toMatch(/one line each/);
	});

	test("validate is re-run after the plan check's fixes", () => {
		expect(checks()).toMatch(/re-run `plan\.sh validate`|`plan\.sh validate` is re-run/);
	});

	test("without dispatch the checks fall back to the controller's own read, said at the stop", () => {
		expect(checks()).toContain("When dispatch is unavailable");
		const unavailable = section(DEEP, "When dispatch is unavailable").replace(/\s+/g, " ");
		expect(unavailable).toMatch(/alignment checks/);
		expect(unavailable).toMatch(/at the stop/);
	});
});

// validate checks coverage from lines it can parse; a plan that names its spec
// only in prose, or its decisions only in step text, gives it nothing to read.
describe("sluice plans cite the decisions they build", () => {
	test("the plan skeleton carries Spec and Builds lines", () => {
		const skeleton = fencedBlocks(DEEP).find((b) => b.startsWith("# Plan:")) ?? "";
		expect(skeleton).toContain("**Spec:**");
		expect(skeleton).toContain("**Builds:**");
	});

	test("the plan format says step prose mentioning a decision does not count as building it", () => {
		const bullets = section(DEEP, "Plan format").split("\n- ").map((b) => b.replace(/\s+/g, " "));
		const builds = bullets.find((b) => b.startsWith("A **Builds** line") || b.includes("`**Builds:**")) ?? "";
		expect(builds).toMatch(/does not count/);
	});

	test("the validate paragraph states what the spec check requires, among the errors, and leaves the messages to plan.sh", () => {
		const format = section(DEEP, "Plan format").replace(/\s+/g, " ");
		const para = format.split("**Run `scripts/plan.sh validate")[1] ?? "";
		const [errors, rest] = para.split("The warnings are");
		const warnings = (rest ?? "").split(/(?<=\.)\s/)[0] ?? "";
		expect(errors).toContain("a Builds line on every task");
		expect(errors).toContain("every decision built");
		expect(errors).toMatch(/none (?:cited is )?invented/);
		expect(para).not.toContain('"no **Spec:** line');
		expect(warnings).toContain("overlap");
		expect(warnings).not.toContain("Builds");
	});

	test("the Spec line says what a relative path is relative to", () => {
		const bullets = section(DEEP, "Plan format").split("\n- ").map((b) => b.replace(/\s+/g, " "));
		const spec = bullets.find((b) => b.startsWith("A **Spec** line")) ?? "";
		expect(spec).toContain("repo root");
		expect(spec).toMatch(/outside a (?:git )?repo/);
	});

	test("the run record opens with the two check outcomes", () => {
		const record = section(DEEP, "The run record").replace(/\s+/g, " ");
		const sentence =
			record.split(/(?<=\.)\s+/).find((s) => /intent check/.test(s) && /plan check/.test(s)) ?? "";
		expect(sentence).toMatch(/sit among those opening rows/);
		expect(sentence).not.toMatch(/\b(never|not)\b/);
	});
});
