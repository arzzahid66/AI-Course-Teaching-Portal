import { isAdmin } from "@/lib/auth";
import {
  getStudents,
  getQuestions,
  getLoginLogs,
} from "@/actions/admin";
import { getBatches, getBatchOverview } from "@/actions/batches";
import { getFeeBoard, getPaymentSettings, getPrivacyMode } from "@/actions/fees";
import { getResourceBoard } from "@/actions/resources";
import { getCurriculumAdmin, getHomeworkBoard } from "@/actions/curriculum";
import { getLibraryAdmin } from "@/actions/library";
import { getFinanceBoard } from "@/actions/finance";
import { getWeeklyBoard } from "@/actions/progress";
import { EMPTY_FINANCE_BOARD } from "@/lib/finance";
import { getMeetingsBoard } from "@/actions/meetings";
import { EMPTY_MEETINGS_BOARD } from "@/lib/meetings";
import {
  getQuizzesAdmin,
  getQuizReattemptRequests,
  getQuizScoreboard,
  getQuizLeaderboard,
} from "@/actions/quiz";
import LoginForm from "./LoginForm";
import AdminDashboard, { type BatchData } from "./AdminDashboard";

export const dynamic = "force-dynamic";

/**
 * Await a data-loading promise but never throw: on failure, log it and return
 * `fallback`, so one section's query failing can't take down the whole page.
 */
async function settle<T>(promise: Promise<T>, fallback: T): Promise<T> {
  try {
    return await promise;
  } catch (e) {
    console.error("[admin] data load failed:", e);
    return fallback;
  }
}

async function loadBatchData(batchId: number, batches: Awaited<ReturnType<typeof getBatches>>): Promise<BatchData | null> {
  const batch = batches.find((b) => b.id === batchId);
  if (!batch) return null;
  const [{ stats, progress }, feeBoard, homework, weekly] = await Promise.all([
    getBatchOverview(batchId),
    settle(getFeeBoard(batchId), { rows: [], payments: [], paymentRows: [] }),
    settle(getHomeworkBoard(batchId), { submissions: [], missing: [] }),
    settle(getWeeklyBoard(batchId), { weeks: [], quizzes: [], students: [], homework: {}, quiz: {} }),
  ]);
  return { batch, stats, feeBoard, homework, progress, weekly };
}

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ batch?: string }>;
}) {
  if (!(await isAdmin())) {
    return <LoginForm />;
  }

  const batches = await settle(getBatches(), []);
  const requested = Number((await searchParams).batch);
  // Default: the requested intake, else the newest one that isn't completed, else the newest.
  const selected =
    batches.find((b) => b.id === requested) ??
    batches.find((b) => b.status !== "completed") ??
    batches[0] ??
    null;

  const [
    batchData,
    students,
    curriculum,
    paymentSettings,
    questions,
    quizzes,
    quizRequests,
    quizScoreboard,
    quizLeaderboard,
    loginLogs,
    resourceBoard,
    privacy,
    library,
    finance,
    meetings,
  ] = await Promise.all([
    selected ? settle(loadBatchData(selected.id, batches), null) : Promise.resolve(null),
    settle(getStudents(), []),
    settle(getCurriculumAdmin(), { levels: [], weekends: [] }),
    settle(getPaymentSettings(), { accounts: [], whatsapp: "" }),
    settle(getQuestions(), []),
    settle(getQuizzesAdmin(selected?.id ?? null), []),
    settle(getQuizReattemptRequests(), []),
    settle(getQuizScoreboard(selected?.id ?? null), { quizzes: [], students: [], scores: {} }),
    settle(getQuizLeaderboard(selected?.id ?? null), { quizzes: [], byQuiz: {} }),
    settle(getLoginLogs(), []),
    settle(getResourceBoard(), { resources: [], requests: [], codeRequests: [], helpVideo: null }),
    settle(getPrivacyMode(), false),
    settle(getLibraryAdmin(), { playlists: [], videos: [] }),
    // Fails (and falls back to empty) until migrations/007_finance.sql is applied.
    settle(getFinanceBoard(), EMPTY_FINANCE_BOARD),
    // Empty until migrations/009_one_to_one.sql is applied.
    settle(getMeetingsBoard(), EMPTY_MEETINGS_BOARD),
  ]);

  return (
    <AdminDashboard
      batches={batches}
      batchData={batchData}
      students={students}
      curriculum={curriculum}
      paymentAccounts={paymentSettings.accounts}
      whatsapp={paymentSettings.whatsapp}
      questions={questions}
      quizzes={quizzes}
      quizRequests={quizRequests}
      quizScoreboard={quizScoreboard}
      quizLeaderboard={quizLeaderboard}
      loginLogs={loginLogs}
      resourceBoard={resourceBoard}
      privacy={privacy}
      library={library}
      finance={finance}
      meetings={meetings}
    />
  );
}
