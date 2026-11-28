import { difficultyBand, normalizeAnswer, type Question, type QuestionFilters } from '../game/schema';

export function privateDeck(questions: readonly Question[]) {
  return questions.map((question) => ({
    prompt: {
      id: question.id,
      prompt: question.prompt,
      category: question.category,
      difficulty: difficultyBand(question.difficulty),
    },
    lookup: Object.fromEntries(
      question.answers.flatMap((answer, index) =>
        [answer.label, ...answer.aliases].map((name) => [normalizeAnswer(name), index]),
      ),
    ),
    answers: question.answers.map(({ label, weight }) => ({ label, weight })),
  }));
}

export function filterDeck(questions: readonly Question[], filters: QuestionFilters) {
  return questions.filter(
    (question) =>
      (!filters.category || filters.category === question.category) &&
      (!filters.difficulty || filters.difficulty === difficultyBand(question.difficulty)),
  );
}
