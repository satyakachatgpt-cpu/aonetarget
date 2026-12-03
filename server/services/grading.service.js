/**
 * Pure Grading Logic for MCQ Tests
 * No Database access allowed here.
 */

export const evaluateTest = ({ questions, answers, test }) => {
  const testNegativeMarking = test.negativeMarking || 0;
  let correctCount = 0;
  let wrongCount = 0;
  let totalMarks = 0;
  let obtainedMarks = 0;
  let negativeMarksTotal = 0;

  const questionResults = questions.map((q, index) => {
    const qIdStr = q.id ? String(q.id) : (q._id ? q._id.toString() : null);
    const compositeId = `${qIdStr || 'q'}_idx_${index}`;
    // Fallback: check if the answer exists under the composite ID first, else try the old qIdStr (for backward compatibility if needed)
    const studentAnswer = answers[compositeId] !== undefined ? answers[compositeId] : (qIdStr ? (answers[qIdStr] || null) : null);
    const rawCorrect = q.correctAnswer || q.correct_answer || q.answer || q['Correct Answer'] || q.correctOption || '';
    const normalizedCorrect = rawCorrect.toString().toUpperCase().trim();
    const isCorrect = studentAnswer && (studentAnswer.toString().toUpperCase().trim() === normalizedCorrect);
    
    // Resolve marks: Test-level wins, then Question-level fallback, then 0. 
    // We use explicit checks for undefined/null/empty string to allow 0.
    const tMarks = (test.marksPerQuestion !== undefined && test.marksPerQuestion !== null && test.marksPerQuestion !== '') ? Number(test.marksPerQuestion) :
                   (test.marks !== undefined && test.marks !== null && test.marks !== '') ? Number(test.marks) : null;
    
    const qMarks = (q.marks !== undefined && q.marks !== null && q.marks !== '') ? Number(q.marks) : 
                   (q.positiveMarks !== undefined && q.positiveMarks !== null && q.positiveMarks !== '') ? Number(q.positiveMarks) : null;
    
    const marks = tMarks !== null ? tMarks : (qMarks !== null ? qMarks : 0);

    const tNeg = (test.negativeMarking !== undefined && test.negativeMarking !== null && test.negativeMarking !== '') ? test.negativeMarking : 
                 (test.negative !== undefined && test.negative !== null && test.negative !== '') ? test.negative : null;
                 
    const qNeg = (q.negativeMarks !== undefined && q.negativeMarks !== null && q.negativeMarks !== '') ? q.negativeMarks : 
                 (q.negative !== undefined && q.negative !== null && q.negative !== '') ? q.negative : null;
    
    const negMarks = Math.abs(Number(tNeg !== null ? tNeg : (qNeg !== null ? qNeg : 0)));

    totalMarks += marks;

    if (studentAnswer) {
      if (isCorrect) {
        correctCount++;
        obtainedMarks += marks;
      } else {
        wrongCount++;
        negativeMarksTotal += negMarks;
        obtainedMarks -= negMarks;
      }
    }

    const rawSolution = q.solution || q.fullSolution || q.questionSolution || q.detailed_solution || null;
    const rawExplanation = q.explanation || q.solutionEn || q.solutionHi || '';
    const collectedImages = [];
    if (rawSolution && typeof rawSolution === 'object' && Array.isArray(rawSolution.images)) {
      rawSolution.images.forEach(img => { if (img && typeof img === 'string') collectedImages.push(img); });
    }
    if (q.solutionImage && typeof q.solutionImage === 'string' && !collectedImages.includes(q.solutionImage)) {
      collectedImages.push(q.solutionImage);
    }
    const solutionText = typeof rawSolution === 'string'
      ? rawSolution.trim()
      : (rawSolution && typeof rawSolution === 'object' ? (rawSolution.text || '').trim() : '');
    const normalizedSolution = (solutionText || collectedImages.length > 0)
      ? {
          heading: (rawSolution && typeof rawSolution === 'object' && rawSolution.heading) ? rawSolution.heading : 'Solution',
          text: solutionText,
          images: collectedImages
        }
      : null;

    return {
      questionId: qIdStr,
      studentAnswer,
      correctAnswer: normalizedCorrect,
      isCorrect,
      marks,
      negativeMarks: (!isCorrect && studentAnswer) ? negMarks : 0,
      solution: normalizedSolution,
      explanation: rawExplanation || solutionText || '',
      solutionImage: collectedImages[0] || null
    };
  });

  const answeredCount = Object.keys(answers).filter(k => answers[k]).length;

  return {
    questionResults,
    totalQuestions: questions.length,
    correctAnswers: correctCount,
    wrongAnswers: wrongCount,
    unanswered: questions.length - answeredCount,
    totalMarks,
    obtainedMarks: Number(obtainedMarks.toFixed(2)),
    negativeMarksTotal: Number(negativeMarksTotal.toFixed(2)),
    percentage: totalMarks > 0 ? Number(((obtainedMarks / totalMarks) * 100).toFixed(2)) : 0,
  };
};
