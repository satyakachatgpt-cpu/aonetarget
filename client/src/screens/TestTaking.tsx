import React, { useState, useEffect, useRef, useCallback } from 'react';
import DOMPurify from 'dompurify';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { getImageUrl } from '@/lib/utils';
import { getAuthHeaders, getAdminHeaders, reportedQuestionsAPI, handleUnauthorized } from '../services/apiClient';
import { useAuthStore } from '../store/authStore';
import { renderQuestionText } from '../components/admin/tests/shared/TestUtils';
import 'katex/dist/katex.min.css';
import { API_BASE_URL } from '../services/apiClient';

type QuestionStatus = 'unanswered' | 'answered' | 'flagged' | 'flagged-answered';

const TestTaking: React.FC = () => {
  const { testId } = useParams<{ testId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  // Capture location.state once in a ref — prevents reset when popstate fires during back-button trap
  const locationStateRef = useRef(location.state);
  const launchedSeriesId = locationStateRef.current?.seriesId;
  const guardPushedRef = useRef(false);
  const isNavigatingAwayRef = useRef(false);

  const [test, setTest] = useState<any>(null);
  const [questions, setQuestions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [errorState, setErrorState] = useState<{
    code?: string;
    message: string;
    courseId?: string;
    courseTitle?: string;
    coursePrice?: number;
    courseImage?: string;
  } | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [flagged, setFlagged] = useState<Set<string>>(new Set());
  const [timeLeft, setTimeLeft] = useState(0);
  const [showPalette, setShowPalette] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [showBackModal, setShowBackModal] = useState(false);
  const [student, setStudent] = useState<any>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startTimeRef = useRef<number>(Date.now());
  const targetEndTimeRef = useRef<number>(0);
  const [reportModal, setReportModal] = useState<{ isOpen: boolean, question: any } | null>(null);
  const [reportIssue, setReportIssue] = useState('');
  const [reportComment, setReportComment] = useState('');
  const [reportingStatus, setReportingStatus] = useState(false);
  const [hasAcceptedTerms, setHasAcceptedTerms] = useState(false);
  const [activeSectionId, setActiveSectionId] = useState<string | null>(null);
  const [leaderboard, setLeaderboard] = useState<any[]>([]);
  const [fetchingLeaderboard, setFetchingLeaderboard] = useState(false);
  const [viewMode, setViewMode] = useState<'summary' | 'solutions'>('summary');
  const [expandedSolutions, setExpandedSolutions] = useState<Record<string, boolean>>({});

  useEffect(() => {
    // Reset session state when changing tests
    setQuestions([]);
    setAnswers({});
    setFlagged(new Set());
    setCurrentIndex(0);
    setSubmitted(false);
    setResult(null);
    setLoading(true);
    setError('');
    setErrorState(null);
    setReportModal(null);
    setHasAcceptedTerms(false);
    setActiveSectionId(null);
    setViewMode('summary');
    setExpandedSolutions({});
    targetEndTimeRef.current = 0;

    const storedStudent = localStorage.getItem('studentData');
    if (storedStudent && storedStudent !== 'undefined') {
      try {
        setStudent(JSON.parse(storedStudent));
      } catch (e) {
        console.error('Failed to parse student data', e);
      }
    }

    const initialState = locationStateRef.current;
    if (initialState?.review && initialState?.resultId) {
      fetchReviewData(initialState.resultId);
    } else {
      fetchTestData();
    }

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  // Only re-run when testId changes — NOT on location.state changes (which happen on popstate)
  }, [testId]);

  const fetchReviewData = async (resultId: string) => {
    try {
      setLoading(true);
      const res = await fetch(`${API_BASE_URL}/test-results/${resultId}`, {
        headers: getAuthHeaders()
      });
      await handleUnauthorized(res, `/api/test-results/${resultId}`);
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(`${errData.error || 'Result not found'} (ID: ${resultId})`);
      }
      const resultData = await res.json();

      // Fetch the test data as well to get questions
      const testRes = await fetch(`${API_BASE_URL}/tests/${testId}`, {
        headers: { ...getAuthHeaders(), ...getAdminHeaders() }
      });
      await handleUnauthorized(testRes, `/api/tests/${testId}`);
      if (!testRes.ok) throw new Error('Test not found');
      const testData = await testRes.json();

      setTest(testData);

      // Build a map of correctAnswer & solution from saved questionResults in DB
      // (Server strips correctAnswer & solution from live question API for students to prevent cheating,
      //  but they ARE saved in the result's questionResults for review purposes)
      const reviewMap: Record<string, { correctAnswer?: string; solution?: any; explanation?: string; solutionImage?: string | null }> = {};
      if (Array.isArray(resultData.questionResults)) {
        resultData.questionResults.forEach((qr: any) => {
          if (qr.questionId) {
            reviewMap[String(qr.questionId)] = {
              correctAnswer: qr.correctAnswer,
              solution: qr.solution,
              explanation: qr.explanation,
              solutionImage: qr.solutionImage
            };
          }
        });
      }

      const q = (Array.isArray(testData.questions) ? testData.questions : []).map((qn: any, index: number) => {
        const qOriginalId = String(qn.id || qn._id || 'q');
        const savedReview = reviewMap[qOriginalId];
        const savedCorrect = savedReview?.correctAnswer || '';
        const fieldCorrect = (qn.correctAnswer || qn.correct_answer || qn.answer || qn['Correct Answer'] || qn.correctOption || '').toString().toUpperCase();
        return {
          ...qn,
          id: `${qOriginalId}_idx_${index}`,
          correctAnswer: savedCorrect || fieldCorrect,
          solution: savedReview?.solution ?? qn.solution,
          explanation: savedReview?.explanation ?? qn.explanation,
          solutionImage: savedReview?.solutionImage ?? qn.solutionImage
        };
      });
      setQuestions(q);

      setAnswers(resultData.answers || {});
      setResult(resultData);
      setSubmitted(true);
    } catch (err: any) {
      setError(err.message || 'Failed to load review data');
    } finally {
      setLoading(false);
    }
  };

  const handleReportSubmit = async () => {
    if (!reportIssue || !reportModal) return;
    setReportingStatus(true);
    try {
      await reportedQuestionsAPI.report({
        studentId: student?.id,
        studentName: student?.name,
        testId: testId,
        testTitle: test?.title || 'Unknown Test',
        questionId: reportModal.question.id,
        questionNumber: questions.findIndex(q => q.id === reportModal.question.id) + 1,
        questionEn: reportModal.question.questionEn || reportModal.question.question || reportModal.question.text,
        questionHi: reportModal.question.questionHi || '',
        issue: reportIssue,
        comment: reportComment
      });
      alert('Report submitted successfully!');
      setReportModal(null);
      setReportIssue('');
      setReportComment('');
    } catch (err) {
      console.error(err);
      alert('Failed to submit report. Please try again.');
    } finally {
      setReportingStatus(false);
    }
  };

  const fetchTestData = async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/tests/${testId}?t=${Date.now()}`, {
        headers: { ...getAuthHeaders(), ...getAdminHeaders() }
      });
      await handleUnauthorized(res, `/api/tests/${testId}`);
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        if (res.status === 403 && errData.code === 'EXPIRED') {
          setErrorState({
            code: 'EXPIRED',
            message: 'Your access to this test series has expired. Please renew your subscription to continue.'
          });
          return;
        }
        if (res.status === 403 && errData.code === 'ENROLLMENT_REQUIRED') {
          setErrorState({
            code: 'ENROLLMENT_REQUIRED',
            message: errData.error || 'You need to enroll in this course to access this test.',
            courseId: errData.courseId,
            courseTitle: errData.courseTitle || 'Related Course',
            coursePrice: errData.coursePrice,
            courseImage: errData.courseImage
          });
          return;
        }
        throw new Error(errData.error || 'Test not found');
      }
      const testData = await res.json();
      if (!testData || typeof testData !== 'object') throw new Error('Invalid test data');
      setTest(testData);
      const q = (Array.isArray(testData.questions) ? testData.questions : []).map((qn: any, index: number) => ({
        ...qn,
        id: `${qn.id || qn._id || 'q'}_idx_${index}`,
        correctAnswer: (qn.correctAnswer || qn.correct_answer || qn.answer || qn['Correct Answer'] || qn.correctOption || '').toString().toUpperCase()
      }));
      setQuestions(q);

      // --- CRITICAL: Hard Expiry vs Personal Duration Calculation ---
      const durationSecs = (testData.duration || 60) * 60;
      let finalTimeLeft = durationSecs;

      // Check if test has a scheduled end time (Hard Expiry)
      const hardExpiryStr = testData.closeDate || testData.endDate || testData.validity;
      if (hardExpiryStr) {
        const hardExpiryDate = new Date(hardExpiryStr);
        if (!isNaN(hardExpiryDate.getTime())) {
          const secsToHardExpiry = Math.floor((hardExpiryDate.getTime() - Date.now()) / 1000);
          
          // Use the smaller of the two: Personal Duration OR Time until Hard Expiry
          if (secsToHardExpiry > 0) {
            finalTimeLeft = Math.min(durationSecs, secsToHardExpiry);
            console.log(`[Timer] Hard expiry in ${secsToHardExpiry}s, Duration in ${durationSecs}s. Final: ${finalTimeLeft}s`);
          } else {
            // Already past hard expiry
            finalTimeLeft = 0;
          }
        }
      }

      setTimeLeft(finalTimeLeft);
      startTimeRef.current = Date.now();
      targetEndTimeRef.current = Date.now() + finalTimeLeft * 1000;

      if (testData?.enableSectionSelector && Array.isArray(testData?.sections) && testData.sections.length > 0) {
        setActiveSectionId(testData.sections[0].id.toString());
      }

    } catch (err: any) {
      setError(err.message || 'Failed to load test');
      setErrorState({ message: err.message || 'Failed to load test' });
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = useCallback(async (autoSubmit = false) => {
    if (submitted || submitting) return;
    setSubmitting(true);
    if (timerRef.current) clearInterval(timerRef.current);

    const timeTaken = Math.floor((Date.now() - startTimeRef.current) / 1000);

    try {
      let res = await fetch(`${API_BASE_URL}/tests/${testId}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({
          studentId: student?.id || student?._id || 'anonymous',
          answers,
          timeTaken,
          courseId: launchedSeriesId
        })
      });

      if (res.status === 401) {
        const errData = await res.clone().json().catch(() => ({}));
        if (errData.code === 'TOKEN_EXPIRED') {
          const refreshed = await useAuthStore.getState().refreshToken();
          if (refreshed) {
            res = await fetch(`${API_BASE_URL}/tests/${testId}/submit`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
              body: JSON.stringify({
                studentId: student?.id || student?._id || 'anonymous',
                answers,
                timeTaken,
                courseId: launchedSeriesId
              })
            });
          }
        }
      }

      await handleUnauthorized(res, `/api/tests/${testId}/submit`);

      if (!res.ok) throw new Error('Failed to submit test');
      const resultData = await res.json();
      setResult(resultData);

      // Restore correct answers & solutions from the submission result into the questions state
      // so they display immediately in the Answer Review panel
      if (Array.isArray(resultData.questionResults)) {
        const reviewMap: Record<string, { correctAnswer?: string; solution?: any; explanation?: string; solutionImage?: string | null }> = {};
        resultData.questionResults.forEach((qr: any) => {
          if (qr.questionId) {
            reviewMap[String(qr.questionId)] = {
              correctAnswer: qr.correctAnswer,
              solution: qr.solution,
              explanation: qr.explanation,
              solutionImage: qr.solutionImage
            };
          }
        });

        setQuestions(prevQuestions => prevQuestions.map(qn => {
          const qOriginalId = String(qn.id).split('_idx_')[0];
          const savedReview = reviewMap[qOriginalId];
          if (savedReview) {
            return {
              ...qn,
              correctAnswer: savedReview.correctAnswer || qn.correctAnswer,
              solution: savedReview.solution ?? qn.solution,
              explanation: savedReview.explanation ?? qn.explanation,
              solutionImage: savedReview.solutionImage ?? qn.solutionImage
            };
          }
          return qn;
        }));
      }

      setSubmitted(true);
    } catch (err: any) {
      console.error('Submit error:', err);
      alert(err.message || 'Failed to submit test. Please check your internet connection and retry.');
    } finally {
      setSubmitting(false);
      setConfirmSubmit(false);
    }
  }, [submitted, submitting, testId, student, answers, questions, test, launchedSeriesId]);

  const handleSubmitRef = useRef(handleSubmit);
  useEffect(() => {
    handleSubmitRef.current = handleSubmit;
  });

  useEffect(() => {
    const needsTerms = test?.termsAndConditions && test?.termsAndConditions.trim() !== '' && test?.termsAndConditions !== '<p><br></p>';
    if (questions.length > 0 && !submitted && (!needsTerms || hasAcceptedTerms)) {
      if (!targetEndTimeRef.current || targetEndTimeRef.current <= Date.now()) {
        targetEndTimeRef.current = Date.now() + Math.max(0, timeLeft) * 1000;
      }

      const checkAndTick = () => {
        // Hard Expiry Real-time Protection
        const hardExpiryStr = test?.closeDate || test?.endDate || test?.validity;
        if (hardExpiryStr) {
          const hardExpiryDate = new Date(hardExpiryStr);
          if (!isNaN(hardExpiryDate.getTime()) && Date.now() >= hardExpiryDate.getTime()) {
            console.log('[Timer] Hard expiry reached! Auto-submitting...');
            if (timerRef.current) clearInterval(timerRef.current);
            setTimeLeft(0);
            handleSubmitRef.current(true);
            return;
          }
        }

        const remaining = Math.max(0, Math.ceil((targetEndTimeRef.current - Date.now()) / 1000));
        setTimeLeft(remaining);

        if (remaining <= 0) {
          if (timerRef.current) clearInterval(timerRef.current);
          handleSubmitRef.current(true);
        }
      };

      checkAndTick();
      timerRef.current = setInterval(checkAndTick, 1000);

      const handleVisibilityChange = () => {
        if (!document.hidden) {
          checkAndTick();
        }
      };
      document.addEventListener('visibilitychange', handleVisibilityChange);

      return () => {
        if (timerRef.current) clearInterval(timerRef.current);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      };
    }

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [questions.length, submitted, hasAcceptedTerms, !!test?.termsAndConditions]);

  // Setup single exam guard when active exam starts
  useEffect(() => {
    const needsTerms = test?.termsAndConditions && test?.termsAndConditions.trim() !== '' && test?.termsAndConditions !== '<p><br></p>';
    
    // Only guard if active test is in progress (not submitted, not loading, questions exist, terms accepted)
    if (submitted || loading || questions.length === 0 || (needsTerms && !hasAcceptedTerms)) {
      return;
    }
    
    if (!guardPushedRef.current) {
      window.history.pushState({ isExamGuard: true }, '', window.location.href);
      guardPushedRef.current = true;
    }
    
    const handleExamPopState = () => {
      // Browser popped the guard entry
      guardPushedRef.current = false;
      setShowBackModal(true);
    };

    const handleAppBack = (e: Event) => {
      e.preventDefault();
      setShowBackModal(true);
    };

    window.addEventListener('popstate', handleExamPopState);
    window.addEventListener('app:backbutton', handleAppBack);
    return () => {
      window.removeEventListener('popstate', handleExamPopState);
      window.removeEventListener('app:backbutton', handleAppBack);
    };
  }, [submitted, loading, questions.length, hasAcceptedTerms, test?.termsAndConditions]);

  const handleResumeTest = () => {
    setShowBackModal(false);
    if (!guardPushedRef.current && !submitted) {
      window.history.pushState({ isExamGuard: true }, '', window.location.href);
      guardPushedRef.current = true;
    }
  };

  const handleResultBack = useCallback(() => {
    if (isNavigatingAwayRef.current) return;
    isNavigatingAwayRef.current = true;
    // Safety reset so a failed/cancelled navigation never permanently locks the Back button
    setTimeout(() => {
      isNavigatingAwayRef.current = false;
    }, 500);

    const origin = locationStateRef.current?.from;
    const seriesId = launchedSeriesId || locationStateRef.current?.seriesId;
    const safeOrigin = typeof origin === 'string' && !origin.startsWith('/test/') ? origin : '';
    const fallbackTarget = safeOrigin || (seriesId ? `/mock-tests?seriesId=${seriesId}` : '/mock-tests');

    guardPushedRef.current = false;
    navigate(fallbackTarget, { replace: true });
  }, [launchedSeriesId, navigate]);

  // Handle back button on Result Page (when test is submitted)
  useEffect(() => {
    if (!submitted) return;

    const handleResultPopState = () => {
      guardPushedRef.current = false;
      handleResultBack();
    };

    const handleAppResultBack = (e: Event) => {
      e.preventDefault();
      handleResultBack();
    };

    window.addEventListener('popstate', handleResultPopState);
    window.addEventListener('app:backbutton', handleAppResultBack);
    return () => {
      window.removeEventListener('popstate', handleResultPopState);
      window.removeEventListener('app:backbutton', handleAppResultBack);
    };
  }, [submitted, handleResultBack]);

  const formatTime = (secs: number) => {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const getTimerColor = () => {
    const totalDuration = (test?.duration || 60) * 60;
    const pct = timeLeft / totalDuration;
    if (pct <= 0.1) return 'text-[#D32F2F] bg-red-50';
    if (pct <= 0.25) return 'text-amber-600 bg-amber-50';
    return 'text-[#1A237E] bg-blue-50';
  };

  const selectAnswer = (questionId: string, option: string) => {
    setAnswers(prev => ({ ...prev, [questionId]: option }));
  };

  const toggleFlag = (questionId: string) => {
    setFlagged(prev => {
      const newSet = new Set(prev);
      if (newSet.has(questionId)) newSet.delete(questionId);
      else newSet.add(questionId);
      return newSet;
    });
  };

  const clearAnswer = (questionId: string) => {
    setAnswers(prev => {
      const newAnswers = { ...prev };
      delete newAnswers[questionId];
      return newAnswers;
    });
  };

  const getQuestionStatus = (questionId: string): QuestionStatus => {
    const isAnswered = answers[questionId] !== undefined;
    const isFlagged = flagged.has(questionId);
    if (isAnswered && isFlagged) return 'flagged-answered';
    if (isAnswered) return 'answered';
    if (isFlagged) return 'flagged';
    return 'unanswered';
  };


  useEffect(() => {
    if (submitted && testId) {
      fetchLeaderboard();
    }
  }, [submitted, testId]);

  const fetchLeaderboard = async () => {
    try {
      setFetchingLeaderboard(true);
      const res = await fetch(`${API_BASE_URL}/tests/${testId}/leaderboard?limit=10`, {
        headers: getAuthHeaders()
      });
      await handleUnauthorized(res, `/api/tests/${testId}/leaderboard`);
      if (res.ok) {
        const data = await res.json();
        setLeaderboard(data.leaderboard || []);
      }
    } catch (err) {
      console.error('Failed to fetch leaderboard:', err);
    } finally {
      setFetchingLeaderboard(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <span className="material-symbols-rounded animate-spin text-5xl text-[#303F9F]">progress_activity</span>
          <p className="text-sm text-gray-500 mt-3">Loading test...</p>
        </div>
      </div>
    );
  }

  if (errorState || error) {
    if (errorState?.code === 'ENROLLMENT_REQUIRED') {
      return (
        <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 sm:p-8 shadow-xl max-w-md w-full border border-gray-100 text-center animate-fade-in-up">
            <div className="w-16 h-16 rounded-3xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto mb-4 border border-amber-100 shadow-inner">
              <span className="material-symbols-rounded text-3xl">lock</span>
            </div>

            <h2 className="text-lg font-black text-gray-900 tracking-tight mb-2">
              Course Enrollment Required
            </h2>
            <p className="text-xs text-gray-500 mb-6 leading-relaxed">
              This mock test is part of a premium batch. Enroll in the course to unlock access to this test and its comprehensive study material.
            </p>

            {/* Linked Course Card Preview */}
            <div className="bg-gray-50 border border-gray-200/80 rounded-2xl p-3.5 mb-6 text-left flex items-center gap-3.5">
              {errorState.courseImage ? (
                <img
                  src={getImageUrl(errorState.courseImage)}
                  alt="Course"
                  className="w-14 h-14 rounded-xl object-cover border border-gray-200 shrink-0"
                />
              ) : (
                <div className="w-14 h-14 rounded-xl bg-[#1A237E]/10 text-[#1A237E] flex items-center justify-center shrink-0">
                  <span className="material-symbols-rounded text-2xl">school</span>
                </div>
              )}
              <div className="flex-1 min-w-0">
                <span className="text-[9px] font-black uppercase tracking-wider text-[#1A237E] bg-blue-50 px-2 py-0.5 rounded-full inline-block mb-1 border border-blue-100">
                  Linked Batch
                </span>
                <h4 className="font-bold text-gray-900 text-xs sm:text-sm truncate">
                  {errorState.courseTitle}
                </h4>
                {errorState.coursePrice !== undefined && errorState.coursePrice > 0 ? (
                  <p className="text-xs font-black text-green-600 mt-0.5">
                    ₹{errorState.coursePrice}
                  </p>
                ) : null}
              </div>
            </div>

            <div className="flex flex-col gap-2.5">
              {errorState.courseId && (
                <button
                  onClick={() => navigate(`/course/${errorState.courseId}`)}
                  className="w-full py-3.5 px-4 bg-gradient-to-r from-[#1A237E] to-[#303F9F] text-white rounded-2xl text-xs font-black uppercase tracking-wider shadow-lg shadow-indigo-900/20 hover:shadow-xl transition-all active:scale-[0.98] flex items-center justify-center gap-2"
                >
                  <span className="material-symbols-rounded text-base">shopping_cart</span>
                  View Course & Enroll Now
                </button>
              )}
              <button
                onClick={handleResultBack}
                className="w-full py-3 px-4 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-2xl text-xs font-bold transition-all active:scale-[0.98]"
              >
                Back to Tests
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="text-center bg-white rounded-2xl p-8 shadow-sm max-w-sm w-full border border-gray-100">
          <span className="material-symbols-rounded text-5xl text-[#D32F2F]">error</span>
          <p className="text-sm text-gray-600 mt-3">{errorState?.message || error}</p>
          <button onClick={handleResultBack} className="mt-4 bg-[#1A237E] text-white px-6 py-2.5 rounded-xl text-xs font-bold">
            Back to Tests
          </button>
        </div>
      </div>
    );
  }

  if (submitted && result) {
    const pctColor = result.percentage >= 70 ? 'text-green-600' : result.percentage >= 40 ? 'text-amber-600' : 'text-[#D32F2F]';
    return (
      <div className="bg-gray-50 pb-8">
        <header className="bg-gradient-to-r from-[#1A237E] to-[#303F9F] text-white pt-10 pb-4 px-4">
          <div className="flex items-center gap-3">
            <button
              onClick={handleResultBack}
              className="p-2 rounded-full hover:bg-white/20 active:scale-95"
            >
              <span className="material-symbols-rounded">arrow_back</span>
            </button>
            <h1 className="text-lg font-bold">Test Results</h1>
          </div>
        </header>

        <div className="p-4 max-w-5xl mx-auto space-y-4">
          {/* A) OVERALL ANALYSIS CARD */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-3.5 flex flex-col items-center">
            <h3 className="text-gray-800 text-[11px] font-black w-full text-left mb-2">Overall Analysis</h3>
            <div className="relative w-[130px] h-[130px] mb-2">
              <svg className="w-full h-full transform -rotate-90">
                <circle cx="65" cy="65" r="58" stroke="currentColor" strokeWidth="10" fill="transparent" className="text-gray-100" />
                <circle cx="65" cy="65" r="58" stroke="currentColor" strokeWidth="10" fill="transparent"
                  strokeDasharray={364.42}
                  strokeDashoffset={364.42 - (364.42 * Math.max(0, result.percentage || 0)) / 100}
                  strokeLinecap="round"
                  className="text-[#1A237E] transition-all duration-1000 ease-out" />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="text-[8px] font-bold text-gray-400 uppercase tracking-widest leading-none">Overall</span>
                <span className="text-xl font-black text-[#1A237E]">{result.percentage}%</span>
              </div>
            </div>
            <div className="text-center mb-2">
              <div className="text-xl font-black text-gray-800 leading-none">
                {result.obtainedMarks} <span className="text-gray-300 text-[10px] font-medium">/ {result.totalMarks}</span>
              </div>
              <p className="text-[8px] font-bold text-gray-400 uppercase tracking-widest mt-0.5">Marks Obtained</p>
            </div>
            <div className="flex flex-wrap justify-center gap-1.5 w-full border-t border-gray-50 pt-2.5">
              <div className="flex items-center gap-1 px-2 py-1 rounded-full bg-green-50 text-green-600 border border-green-100">
                <span className="w-1.5 h-1.5 rounded-full bg-green-600"></span>
                <span className="text-[9px] font-bold">{result.correctAnswers} Correct</span>
              </div>
              <div className="flex items-center gap-1 px-2 py-1 rounded-full bg-red-50 text-red-600 border border-red-100">
                <span className="w-1.5 h-1.5 rounded-full bg-red-600"></span>
                <span className="text-[9px] font-bold">{result.wrongAnswers} Wrong</span>
              </div>
              <div className="flex items-center gap-1 px-2 py-1 rounded-full bg-gray-50 text-gray-500 border border-gray-100">
                <span className="w-1.5 h-1.5 rounded-full bg-gray-400"></span>
                <span className="text-[9px] font-bold">{result.unanswered} Skipped</span>
              </div>
            </div>
          </div>

          {/* Solution Button - Placed between Overall Analysis and Rank */}
          <button
            onClick={() => setViewMode('solutions')}
            className="w-full bg-white text-[#1A237E] py-4 rounded-2xl text-sm font-black flex items-center justify-center gap-3 shadow-sm border border-blue-100 hover:bg-blue-50 transition-all active:scale-[0.98]"
          >
            <span className="material-symbols-rounded text-[22px]">visibility</span>
            VIEW DETAILED SOLUTIONS & REVIEW
          </button>

          {viewMode === 'summary' && (
            <>

              {/* B) RANK + SCORE CARD */}
              <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-3.5 flex flex-col items-center">
                <div className="w-full text-center py-1">
                  <h2 className="text-2xl font-black text-[#1A237E] tracking-tight">Rank #{result.rank || '--'}</h2>
                  <p className="text-[10px] text-gray-400 font-bold uppercase tracking-widest mt-0.5">
                    {result.totalStudents ? `Of ${result.totalStudents} Students` : 'Of -- Students'}
                  </p>
                </div>
                <div className="w-full space-y-2 mt-2">
                  <div className="flex justify-between items-end">
                    <div>
                      <p className="text-[8px] font-bold text-gray-400 uppercase tracking-widest">Your Score</p>
                      <p className="text-base font-black text-gray-800">{result.obtainedMarks} / {result.totalMarks}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-[8px] font-bold text-gray-400 uppercase tracking-widest">Percentage</p>
                      <p className="text-base font-black text-[#1A237E]">{result.percentage}%</p>
                    </div>
                  </div>
                  <div className="h-1.5 w-full bg-gray-100 rounded-full overflow-hidden">
                    <div className="h-full bg-gradient-to-r from-[#1A237E] to-[#303F9F] rounded-full transition-all duration-1000" style={{ width: `${result.percentage}%` }}></div>
                  </div>
                </div>
              </div>

              {/* C) TIME ANALYSIS CARD */}
              <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-3.5 flex flex-col items-center">
                <h3 className="text-gray-800 text-[11px] font-black w-full text-left mb-0.5">Time Analysis</h3>
                <p className="text-[9px] text-gray-400 font-bold uppercase tracking-widest w-full text-left mb-3">
                  Total Test Time: {formatTime((test?.duration || 60) * 60)}
                </p>
                <div className="relative w-[130px] h-[130px] mb-2">
                  <svg className="w-full h-full transform -rotate-90">
                    <circle cx="65" cy="65" r="58" stroke="currentColor" strokeWidth="10" fill="transparent" className="text-gray-100" />
                    <circle cx="65" cy="65" r="58" stroke="currentColor" strokeWidth="10" fill="transparent"
                      strokeDasharray={364.42}
                      strokeDashoffset={364.42 - (364.42 * Math.min(100, (result.timeTaken / (Math.max(1, (test?.duration || 60)) * 60)) * 100)) / 100}
                      strokeLinecap="round"
                      className="text-purple-600 transition-all duration-1000 ease-out" />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                    <span className="text-[8px] font-bold text-gray-400 uppercase tracking-widest leading-none">Time</span>
                    <span className="text-[8px] font-bold text-gray-400 uppercase tracking-widest leading-none mt-0.5">Distribution</span>
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-xl font-black text-gray-800 leading-none">{formatTime(result.timeTaken)}</div>
                  <p className="text-[8px] font-bold text-gray-400 uppercase tracking-widest mt-0.5">Time Taken</p>
                </div>
              </div>

              {/* D) PERFORMANCE DETAILS STRIP */}
              <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                {[
                  { label: 'Correct', value: result.correctAnswers, color: 'text-green-600', bg: 'bg-green-50', icon: 'check_circle' },
                  { label: 'Wrong', value: result.wrongAnswers, color: 'text-red-600', bg: 'bg-red-50', icon: 'cancel' },
                  { label: 'Skipped', value: result.unanswered, color: 'text-gray-500', bg: 'bg-gray-50', icon: 'remove_circle' },
                  { label: 'Accuracy', value: `${result.percentage}%`, color: 'text-[#1A237E]', bg: 'bg-blue-50', icon: 'ads_click' },
                  { label: 'Total Questions', value: result.totalQuestions, color: 'text-gray-700', bg: 'bg-gray-100', icon: 'quiz' },
                  { label: 'Negative Marks', value: `-${result.negativeMarksTotal || 0}`, color: 'text-amber-700', bg: 'bg-amber-50', icon: 'trending_down' }
                ].map(stat => (
                  <div key={stat.label} className={`${stat.bg} rounded-xl p-2 flex flex-col border border-transparent`}>
                    <span className="material-symbols-rounded text-base mb-0.5 opacity-70">{stat.icon}</span>
                    <div className={`text-base font-black ${stat.color} leading-none`}>{stat.value}</div>
                    <p className="text-[7px] font-bold text-gray-400 uppercase tracking-wider mt-0.5">{stat.label}</p>
                  </div>
                ))}
              </div>

              {/* Leaderboard Section */}
              <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
                <div className="p-3 border-b border-gray-50 flex flex-col">
                  <h2 className="text-base font-black text-gray-800 tracking-tight">Leaderboard</h2>
                  <p className="text-[8px] text-gray-400 font-medium">Top 10 Students</p>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-gray-50/50 text-[8px] font-bold text-gray-400 uppercase tracking-widest">
                        <th className="px-3 py-1.5">Rank</th>
                        <th className="px-3 py-1.5">Student</th>
                        <th className="px-3 py-1.5">Marks</th>
                        <th className="px-3 py-1.5">Time</th>
                      </tr>
                    </thead>
                    <tbody className="text-[11px]">
                      {fetchingLeaderboard ? (
                        <tr>
                          <td colSpan={4} className="px-3 py-6 text-center">
                            <span className="material-symbols-rounded animate-spin text-xl text-gray-300">progress_activity</span>
                          </td>
                        </tr>
                      ) : leaderboard.length > 0 ? (
                        leaderboard.map((row, idx) => {
                          const isMe = String(row.studentId) === String(student?.id);
                          return (
                            <tr key={idx} className={`border-b border-gray-50 transition-colors ${isMe ? 'bg-blue-50/50' : 'hover:bg-gray-50/30'}`}>
                              <td className="px-3 py-1.5">
                                <div className={`w-6 h-6 rounded-lg flex items-center justify-center font-black text-[9px]
                                                ${row.rank === 1 ? 'bg-amber-100 text-amber-600' :
                                    row.rank === 2 ? 'bg-slate-100 text-slate-500' :
                                      row.rank === 3 ? 'bg-orange-100 text-orange-600' : 'text-gray-400'}`}>
                                  {row.rank}
                                </div>
                              </td>
                              <td className="px-3 py-1.5">
                                <span className={`font-bold ${isMe ? 'text-[#1A237E]' : 'text-gray-700'}`}>
                                  {row.studentName || 'Unknown'}
                                </span>
                              </td>
                              <td className="px-3 py-1.5 font-black text-gray-800">{row.obtainedMarks}</td>
                              <td className="px-3 py-1.5 text-gray-500 font-medium">{formatTime(row.timeTaken)}</td>
                            </tr>
                          );
                        })
                      ) : (
                        <tr>
                          <td colSpan={4} className="px-3 py-6 text-center text-gray-400 font-medium">Leaderboard not available</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Current Rank if not in Top 10 */}
              {result.rank > 10 && (
                <div className="bg-[#1A237E] rounded-2xl p-4 flex items-center justify-between text-white shadow-lg shadow-blue-900/20">
                  <div className="flex items-center gap-3">
                    <span className="material-symbols-rounded text-sm">info</span>
                    <span className="text-xs font-bold">Your Position: <span className="text-amber-400">#{result.rank}</span></span>
                  </div>
                </div>
              )}
            </>
          )}

          {viewMode === 'solutions' && (
            <div className="space-y-4 pb-4">
              <button
                onClick={() => setViewMode('summary')}
                className="flex items-center gap-2 text-[#1A237E] font-bold text-sm bg-white px-4 py-2.5 rounded-xl shadow-sm border border-blue-50 hover:bg-blue-100 transition-all active:scale-[0.98]"
              >
                <span className="material-symbols-rounded">arrow_back</span>
                Back to Result Summary
              </button>

              {questions.length > 0 && (
                <div className="bg-white rounded-xl shadow-sm p-4 mb-4">
                  <h3 className="font-bold text-sm mb-3 text-gray-700">Answer Review</h3>
                  <div className="space-y-3">
                    {questions.map((q, idx) => {
                      const studentAnsRaw = answers[q.id] || answers[String(q.id).split('_idx_')[0]] || null;
                      const studentAns = studentAnsRaw ? studentAnsRaw.toString().toUpperCase().trim() : null;
                      const correctAns = (q.correctAnswer || '').toString().toUpperCase().trim();
                      const isCorrect = studentAns && correctAns ? studentAns === correctAns : false;

                      const reviewOptions = [
                        { key: 'A', value: q.optionA || q.displayOptions?.[0]?.text || q.options?.[0]?.text, image: q.optionAImage || q.displayOptions?.[0]?.image || q.options?.[0]?.image },
                        { key: 'B', value: q.optionB || q.displayOptions?.[1]?.text || q.options?.[1]?.text, image: q.optionBImage || q.displayOptions?.[1]?.image || q.options?.[1]?.image },
                        { key: 'C', value: q.optionC || q.displayOptions?.[2]?.text || q.options?.[2]?.text, image: q.optionCImage || q.displayOptions?.[2]?.image || q.options?.[2]?.image },
                        { key: 'D', value: q.optionD || q.displayOptions?.[3]?.text || q.options?.[3]?.text, image: q.optionDImage || q.displayOptions?.[3]?.image || q.options?.[3]?.image },
                      ].filter(opt => opt.value || opt.image);

                      const solObj = q.solution && typeof q.solution === 'object' ? q.solution : null;
                      const solHeading = solObj?.heading || 'Solution';
                      const solText =
                        solObj?.text ||
                        (typeof q.solution === 'string' ? q.solution : '') ||
                        q.explanation ||
                        q.solutionEn ||
                        q.solutionHi ||
                        q.fullSolution ||
                        q.questionSolution ||
                        q.detailed_solution ||
                        '';
                      const solImages: string[] = Array.from(new Set([
                        ...(Array.isArray(solObj?.images) ? solObj.images.filter(Boolean) : []),
                        ...(q.solutionImage ? [q.solutionImage] : [])
                      ]));
                      const hasSolText = Boolean(
                        solText &&
                        (/<img\b/i.test(solText) || solText.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim())
                      );
                      const hasSolution = Boolean(hasSolText || solImages.length > 0);
                      const isSolutionOpen = Boolean(expandedSolutions[q.id]);

                      return (
                        <div key={q.id} className={`p-3.5 rounded-xl border ${studentAns ? (isCorrect ? 'border-green-200 bg-green-50/40' : 'border-red-200 bg-red-50/40') : 'border-gray-200 bg-gray-50/60'}`}>
                          <div className="flex items-start justify-between gap-2 mb-2.5">
                            <div className="text-xs font-bold text-gray-800 leading-relaxed flex-1">
                              Q{idx + 1}. {renderQuestionText(q.questionEn || q.question || q.text)}
                              {q.questionHi && (
                                <div className="mt-1 text-gray-500 font-medium">
                                  {renderQuestionText(q.questionHi)}
                                </div>
                              )}
                            </div>
                            <span className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                              studentAns
                                ? (isCorrect ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700')
                                : 'bg-gray-200 text-gray-600'
                            }`}>
                              {studentAns ? (isCorrect ? 'Correct' : 'Wrong') : 'Skipped'}
                            </span>
                          </div>

                          {q.questionImage && (
                            <img src={getImageUrl(q.questionImage)} alt="Question" className="mb-3 max-w-full rounded-lg border max-h-48 object-contain bg-white" />
                          )}

                          {/* 4 Options with Green/Red & Selected Tick */}
                          {reviewOptions.length > 0 && (
                            <div className="space-y-2 mt-2">
                              {reviewOptions.map(opt => {
                                const isCorrectOpt = correctAns === opt.key;
                                const isSelectedOpt = studentAns === opt.key;

                                let containerCls = 'border-gray-200 bg-white text-gray-700';
                                let badgeCls = 'bg-gray-100 text-gray-600';

                                if (isCorrectOpt) {
                                  containerCls = 'border-green-500 bg-green-50 text-green-900';
                                  badgeCls = 'bg-green-600 text-white';
                                } else if (isSelectedOpt) {
                                  containerCls = 'border-red-500 bg-red-50 text-red-900';
                                  badgeCls = 'bg-red-600 text-white';
                                } else if (correctAns) {
                                  containerCls = 'border-red-300 bg-red-50/70 text-red-900';
                                  badgeCls = 'bg-red-500 text-white';
                                }

                                return (
                                  <div
                                    key={opt.key}
                                    className={`flex items-start gap-2.5 p-2.5 rounded-lg border text-xs transition-colors ${containerCls}`}
                                  >
                                    <span className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 mt-0.5 ${badgeCls}`}>
                                      {opt.key}
                                    </span>
                                    <div className="flex-1 min-w-0">
                                      {opt.value && (
                                        <div className="leading-snug font-medium">
                                          {renderQuestionText(opt.value)}
                                        </div>
                                      )}
                                      {opt.image && (
                                        <img src={getImageUrl(opt.image)} alt={`Option ${opt.key}`} className="mt-1.5 max-h-28 rounded border object-contain bg-white" />
                                      )}
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0 mt-0.5 flex-wrap justify-end">
                                      {isSelectedOpt && (
                                        <span
                                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold ${
                                            isCorrectOpt ? 'bg-green-600 text-white' : 'bg-red-600 text-white'
                                          }`}
                                          title="Your selected option"
                                        >
                                          <span className="material-symbols-rounded text-[13px]">check</span>
                                          You selected
                                        </span>
                                      )}
                                      {isCorrectOpt && (
                                        <span className="inline-flex items-center px-2 py-0.5 rounded bg-green-600 text-white text-[10px] font-bold">
                                          Correct
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {/* Collapsible Solution Bar (Text + Images only) */}
                          <div className="mt-3 pt-2.5 border-t border-gray-200/70 flex flex-wrap items-center justify-between gap-2">
                            {hasSolution ? (
                              <button
                                type="button"
                                onClick={() => setExpandedSolutions(prev => ({ ...prev, [q.id]: !prev[q.id] }))}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-50 text-[#1A237E] text-[11px] font-bold hover:bg-indigo-100 transition-colors"
                              >
                                <span className="material-symbols-rounded text-[15px]">
                                  {isSolutionOpen ? 'expand_less' : 'lightbulb'}
                                </span>
                                {isSolutionOpen ? 'Hide Solution' : 'View Solution'}
                              </button>
                            ) : (
                              <span className="text-[10px] text-gray-400 font-medium">No solution added</span>
                            )}

                            <button
                              type="button"
                              onClick={() => setReportModal({ isOpen: true, question: q })}
                              className="flex items-center gap-1 text-[10px] text-amber-600 font-bold hover:bg-amber-50 px-2 py-1 rounded transition-colors"
                            >
                              <span className="material-symbols-rounded text-[14px]">report</span>
                              Report Issue
                            </button>
                          </div>

                          {hasSolution && isSolutionOpen && (
                            <div className="mt-2.5 p-3 rounded-lg bg-white border border-indigo-100 space-y-2">
                              <p className="text-[10px] font-black text-indigo-700 uppercase tracking-wider">{solHeading}</p>
                              {hasSolText && (
                                /<[a-z][\s\S]*>/i.test(solText) && !/\$[^$]+\$/.test(solText) ? (
                                  <div
                                    className="text-xs text-gray-700 leading-relaxed prose prose-sm max-w-none"
                                    dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(solText) }}
                                  />
                                ) : (
                                  <div className="text-xs text-gray-700 leading-relaxed">
                                    {renderQuestionText(solText)}
                                  </div>
                                )
                              )}
                              {solImages.length > 0 && (
                                <div className="flex flex-wrap gap-2 pt-1">
                                  {solImages.map((imgUrl, imgIdx) => (
                                    <img
                                      key={imgIdx}
                                      src={getImageUrl(imgUrl)}
                                      alt={`Solution ${imgIdx + 1}`}
                                      className="max-h-48 rounded-lg border border-gray-200 object-contain bg-gray-50"
                                    />
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {viewMode === 'summary' && (
            <button
              onClick={() => navigate(-1)}
              className="w-full bg-[#1A237E] text-white py-3 rounded-xl text-sm font-bold flex items-center justify-center gap-2"
            >
              <span className="material-symbols-rounded text-[18px]">arrow_back</span>
              Back to Mock Tests
            </button>
          )}

          {/* Report Question Modal (inside results view) */}
          {reportModal && (
            <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 backdrop-blur-sm">
              <div className="bg-white rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
                <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 bg-white">
                  <h3 className="text-sm font-bold text-gray-800">Report Issue</h3>
                  <button
                    onClick={() => setReportModal(null)}
                    className="text-gray-400 hover:text-black transition-colors"
                  >
                    <span className="material-symbols-rounded text-[20px]">close</span>
                  </button>
                </div>

                <div className="p-6">
                  <div className="bg-amber-50 border border-amber-100 rounded-xl p-3 mb-4">
                    <p className="text-[11px] font-bold text-amber-800 uppercase tracking-wider mb-1">Question Content</p>
                    <p className="text-[12px] text-amber-900 line-clamp-3 leading-relaxed">
                      {reportModal.question?.question || reportModal.question?.questionEn || reportModal.question?.text}
                    </p>
                  </div>

                  <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-2">Select Issue Type</p>
                  <div className="space-y-2 mb-4">
                    {['Formatting Issue', 'Wrong Answer', 'Wrong Question', 'Image Hidden/Broken', 'Other'].map(issue => (
                      <button
                        key={issue}
                        onClick={() => setReportIssue(issue)}
                        className={`w-full text-left px-4 py-2.5 rounded-xl border text-[13px] transition-all ${reportIssue === issue
                          ? 'border-[#1A237E] bg-blue-50 text-[#1A237E] font-bold shadow-sm'
                          : 'border-gray-100 text-gray-600 hover:border-gray-200 hover:bg-gray-50'}`}
                      >
                        {issue}
                      </button>
                    ))}
                  </div>

                  <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-2">Comment (Optional)</p>
                  <textarea
                    value={reportComment}
                    onChange={(e) => setReportComment(e.target.value)}
                    placeholder="Explain the issue in detail..."
                    className="w-full h-24 p-3 bg-gray-50 border border-gray-100 rounded-xl text-[13px] mb-5 focus:outline-none focus:border-[#1A237E] focus:bg-white transition-all resize-none"
                  />

                  <div className="flex gap-3">
                    <button
                      onClick={() => setReportModal(null)}
                      className="flex-1 py-3 rounded-xl border border-gray-100 text-gray-600 text-sm font-bold hover:bg-gray-50 transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={handleReportSubmit}
                      disabled={!reportIssue || reportingStatus}
                      className="flex-1 py-3 rounded-xl bg-[#1A237E] text-white text-sm font-bold flex items-center justify-center gap-2 shadow-lg shadow-blue-900/20 disabled:opacity-50 disabled:pointer-events-none active:scale-[0.98] transition-all"
                    >
                      {reportingStatus ? (
                        <span className="material-symbols-rounded animate-spin text-[18px]">progress_activity</span>
                      ) : (
                        <>
                          <span className="material-symbols-rounded text-[18px]">send</span>
                          Submit
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  const isSectionEnabled = (test?.enableSectionSelector === true || test?.enableSectionSelector === 'true') && Array.isArray(test?.sections) && test.sections.length > 0;

  const displayQuestions = isSectionEnabled && activeSectionId
    ? questions.filter((q: any) => String(q.sectionId) === String(activeSectionId))
    : questions;

  const currentQuestion = displayQuestions[currentIndex];
  const answeredCount = questions.filter(q => answers[q.id] !== undefined).length;
  const flaggedCount = questions.filter(q => flagged.has(q.id)).length;
  const remainingCount = questions.length - answeredCount;
  const isSectionMode = Array.isArray(test?.sections) && test.sections.length > 0 && !!activeSectionId;
  const currentSectionIndex = isSectionMode 
    ? test.sections.findIndex((s: any) => String(s.id) === String(activeSectionId)) 
    : -1;
  const isLastQuestionInSection = currentIndex === displayQuestions.length - 1;
  const isLastSection = !isSectionMode || currentSectionIndex === -1 || currentSectionIndex === test.sections.length - 1;
  const isFinalQuestionOfTest = isLastQuestionInSection && isLastSection;

  const handleNextSection = () => {
    if (!test?.sections || currentSectionIndex === -1) return;
    const nextSection = test.sections[currentSectionIndex + 1];
    if (nextSection) {
      setActiveSectionId(nextSection.id.toString());
      setCurrentIndex(0);
      setShowPalette(false);
    }
  };

  const needsTerms = test?.termsAndConditions && test?.termsAndConditions.trim() !== '' && test?.termsAndConditions !== '<p><br></p>';

  if (!loading && !error && !submitted && needsTerms && !hasAcceptedTerms) {
    return (
      <div className="fixed inset-0 bg-gray-50 flex flex-col">
        <header 
          className="bg-[#1A237E] text-white px-4 flex items-center justify-between flex-shrink-0 z-30 shadow-md"
          style={{ paddingTop: 'max(env(safe-area-inset-top, 0px), 14px)', paddingBottom: '12px' }}
        >
          <div className="flex items-center gap-3">
            <button
              onClick={() => navigate(-1)}
              className="p-1.5 rounded-full hover:bg-white/20 transition-colors"
              title="Back to Tests"
            >
              <span className="material-symbols-rounded text-[20px]">arrow_back</span>
            </button>
            <h1 className="text-sm font-bold flex-1 truncate">{test?.title || test?.name || 'Test Instructions'}</h1>
          </div>
        </header>

        <div className="flex-1 overflow-hidden p-3 sm:p-4 max-w-3xl mx-auto w-full flex flex-col min-h-0">
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden flex flex-col flex-1 min-h-0">
            <div className="p-4 sm:p-5 border-b border-gray-100 bg-blue-50/40 flex items-center justify-between flex-shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#1A237E]/10 flex items-center justify-center text-[#1A237E] flex-shrink-0">
                  <span className="material-symbols-rounded text-xl">gavel</span>
                </div>
                <div>
                  <h2 className="text-base sm:text-lg font-black text-gray-800 tracking-tight">Terms &amp; Conditions</h2>
                  <p className="text-xs text-gray-500 font-medium">Please read carefully before starting the test</p>
                </div>
              </div>
            </div>

            <div className="p-4 sm:p-6 flex-1 overflow-y-auto prose max-w-none text-[14px] sm:text-[14.5px] leading-relaxed text-gray-700 [&>ul]:list-disc [&>ul]:pl-5 [&>ul>li]:mb-2 [&>ol]:list-decimal [&>ol]:pl-5 [&>ol>li]:mb-2 [&>p]:mb-4" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(test.termsAndConditions || '') }} />

            <div 
              className="p-4 sm:p-5 border-t border-gray-100 bg-gray-50 flex flex-col gap-2.5 flex-shrink-0"
              style={{ paddingBottom: 'max(env(safe-area-inset-bottom, 0px), 16px)' }}
            >
              <div className="text-[11px] sm:text-xs text-center text-gray-500">
                By clicking start, you agree to all the terms listed above. The timer will start immediately.
              </div>
              <button
                onClick={() => {
                  setHasAcceptedTerms(true);
                  startTimeRef.current = Date.now();
                  targetEndTimeRef.current = Date.now() + (timeLeft > 0 ? timeLeft : (test?.duration || 60) * 60) * 1000;
                }}
                className="w-full py-3.5 sm:py-4 bg-[#1A237E] text-white rounded-xl text-[14px] font-bold uppercase tracking-wider hover:bg-[#283593] transition-all shadow-md hover:shadow-lg active:scale-[0.98] flex items-center justify-center gap-2"
              >
                I Accept &amp; Start Test
                <span className="material-symbols-rounded text-[20px]">arrow_forward</span>
              </button>
              <button
                onClick={() => navigate(-1)}
                className="w-full py-2.5 sm:py-3 bg-white text-gray-600 rounded-xl text-[13px] font-bold border border-gray-200 hover:bg-gray-50 transition-all"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-gray-50 flex flex-col">
      <header 
        className="bg-[#1A237E] text-white px-4 flex items-center justify-between flex-shrink-0 z-30"
        style={{ paddingTop: 'max(env(safe-area-inset-top, 0px), 14px)', paddingBottom: '12px' }}
      >
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <button
            onClick={() => {
              setShowBackModal(true);
            }}
            className="p-1.5 rounded-full hover:bg-white/20"
          >
            <span className="material-symbols-rounded text-[20px]">close</span>
          </button>
          <h1 className="text-sm font-bold truncate">{test?.title || test?.name || 'Test'}</h1>
        </div>

        <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full ${getTimerColor()} font-mono font-bold text-sm`}>
          <span className="material-symbols-rounded text-[16px]">timer</span>
          {formatTime(timeLeft)}
        </div>
      </header>

      {isSectionEnabled && (
        <div className="bg-white border-b border-gray-100 overflow-x-auto hide-scrollbar flex items-center px-4 py-2 shadow-sm flex-shrink-0 z-20">
          {test.sections.map((sec: any) => {
            const secQCount = questions.filter(
              (q: any) => String(q.sectionId) === String(sec.id)
            ).length;
            return (
              <button
                key={sec.id}
                onClick={() => {
                  setActiveSectionId(sec.id.toString());
                  setCurrentIndex(0);
                  setShowPalette(false);
                }}
                className={`whitespace-nowrap px-4 py-2 text-[13px] font-bold rounded-lg transition-all mx-1 ${activeSectionId === sec.id.toString()
                  ? 'bg-[#1A237E]/10 text-[#1A237E]'
                  : 'text-gray-500 hover:bg-gray-50'
                  }`}
              >
                {sec.partTitle || sec.section || 'Section'}
                {secQCount > 0 && (
                  <span className="ml-1.5 text-[11px] opacity-70">
                    ({secQCount})
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      <div className="bg-white border-b border-gray-100 px-4 py-2 flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-3 text-[10px] text-gray-500">
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-green-500"></span>
            {answeredCount} Answered
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-gray-300"></span>
            {remainingCount} Remaining
          </span>
          {flaggedCount > 0 && (
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-amber-500"></span>
              {flaggedCount} Flagged
            </span>
          )}
        </div>
        <button
          onClick={() => setShowPalette(!showPalette)}
          className="flex items-center gap-1 text-[#303F9F] text-xs font-bold"
        >
          <span className="material-symbols-rounded text-[16px]">grid_view</span>
          {displayQuestions.length > 0 ? currentIndex + 1 : 0}/{displayQuestions.length}
        </button>
      </div>

      {showPalette && (
        <div className="bg-white border-b border-gray-200 p-4 shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-bold text-gray-700">Question Palette</h3>
            <button onClick={() => setShowPalette(false)}>
              <span className="material-symbols-rounded text-gray-400 text-[18px]">close</span>
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {displayQuestions.map((q, idx) => {
              const status = getQuestionStatus(q.id);
              let bg = 'bg-gray-100 text-gray-600';
              if (status === 'answered') bg = 'bg-green-500 text-white';
              else if (status === 'flagged') bg = 'bg-amber-500 text-white';
              else if (status === 'flagged-answered') bg = 'bg-purple-500 text-white';
              const isCurrent = idx === currentIndex;
              return (
                <button
                  key={q.id}
                  onClick={() => { setCurrentIndex(idx); setShowPalette(false); }}
                  className={`w-9 h-9 rounded-lg text-xs font-bold ${bg} ${isCurrent ? 'ring-2 ring-[#1A237E] ring-offset-1' : ''}`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>
          <div className="flex gap-4 mt-3 text-[9px] text-gray-400">
            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-green-500"></span> Answered</span>
            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-amber-500"></span> Flagged</span>
            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-gray-100 border"></span> Not Visited</span>
          </div>
        </div>
      )}

      <div className="flex-1 p-4 overflow-y-auto">
        {currentQuestion ? (
          <div>
            <div className="flex items-center justify-between mb-4">
              <span className="text-[10px] font-bold text-[#303F9F] bg-blue-50 px-2 py-1 rounded">
                Question {currentIndex + 1} of {displayQuestions.length}
              </span>
              <div className="flex items-center gap-2">
                <div className="flex flex-col items-end">
                  <span className="text-[10px] font-black text-green-600">
                    +{(function () {
                      const tMarks = (test?.marksPerQuestion !== undefined && test?.marksPerQuestion !== null && test?.marksPerQuestion !== '') ? Number(test.marksPerQuestion) :
                        (test?.marks !== undefined && test?.marks !== null && test?.marks !== '') ? Number(test.marks) : null;
                      const qMarks = (currentQuestion?.marks !== undefined && currentQuestion?.marks !== null && currentQuestion?.marks !== '') ? Number(currentQuestion?.marks) :
                        (currentQuestion?.positiveMarks !== undefined && currentQuestion?.positiveMarks !== null && currentQuestion?.positiveMarks !== '') ? Number(currentQuestion?.positiveMarks) : null;
                      return tMarks !== null ? tMarks : (qMarks !== null ? qMarks : 0);
                    })()}
                  </span>
                  <span className="text-[10px] font-black text-red-500">
                    -{(function () {
                      const tNeg = (test?.negativeMarking !== undefined && test?.negativeMarking !== null && test?.negativeMarking !== '') ? test.negativeMarking :
                        (test?.negative !== undefined && test?.negative !== null && test?.negative !== '') ? test.negative : null;
                      const qNeg = (currentQuestion?.negativeMarks !== undefined && currentQuestion?.negativeMarks !== null && currentQuestion?.negativeMarks !== '') ? currentQuestion?.negativeMarks :
                        (currentQuestion?.negative !== undefined && currentQuestion?.negative !== null && currentQuestion?.negative !== '') ? currentQuestion?.negative : null;
                      return Math.abs(Number(tNeg !== null ? tNeg : (qNeg !== null ? qNeg : 0)));
                    })()}
                  </span>
                </div>
                <button
                  onClick={() => currentQuestion && setReportModal({ isOpen: true, question: currentQuestion })}
                  className="p-1.5 rounded-full bg-gray-100 text-amber-600 hover:bg-amber-50 transition-colors"
                  title="Report Issue"
                >
                  <span className="material-symbols-rounded text-[18px]">report</span>
                </button>
                <button
                  onClick={() => currentQuestion && toggleFlag(currentQuestion.id)}
                  className={`p-1.5 rounded-full ${flagged.has(currentQuestion?.id) ? 'bg-amber-100 text-amber-600' : 'bg-gray-100 text-gray-400'}`}
                >
                  <span className="material-symbols-rounded text-[18px]">
                    {flagged.has(currentQuestion?.id) ? 'flag' : 'outlined_flag'}
                  </span>
                </button>
              </div>
            </div>

            <div className="bg-white rounded-xl p-4 shadow-sm mb-4">
              <div className="space-y-2">
                <div className="text-sm font-bold text-gray-800 leading-relaxed">
                  {renderQuestionText(currentQuestion.questionEn || currentQuestion.question || currentQuestion.text)}
                </div>
                {(currentQuestion.questionHi) && (
                  <div className="text-[13px] text-gray-600 leading-relaxed border-t border-gray-50 pt-2">
                    {renderQuestionText(currentQuestion.questionHi)}
                  </div>
                )}
              </div>
              {currentQuestion.questionImage && (
                <img src={getImageUrl(currentQuestion.questionImage)} alt="Question" className="mt-3 max-w-full rounded-lg border max-h-60 object-contain" />
              )}
            </div>

            <div className="space-y-3">
              {[
                { key: 'A', value: currentQuestion.optionA || currentQuestion.displayOptions?.[0]?.text, image: currentQuestion.optionAImage || currentQuestion.displayOptions?.[0]?.image },
                { key: 'B', value: currentQuestion.optionB || currentQuestion.displayOptions?.[1]?.text, image: currentQuestion.optionBImage || currentQuestion.displayOptions?.[1]?.image },
                { key: 'C', value: currentQuestion.optionC || currentQuestion.displayOptions?.[2]?.text, image: currentQuestion.optionCImage || currentQuestion.displayOptions?.[2]?.image },
                { key: 'D', value: currentQuestion.optionD || currentQuestion.displayOptions?.[3]?.text, image: currentQuestion.optionDImage || currentQuestion.displayOptions?.[3]?.image },
              ].map(opt => {
                if (!opt.value && !opt.image) return null;
                const isSelected = answers[currentQuestion.id] === opt.key;
                return (
                  <button
                    key={opt.key}
                    onClick={() => currentQuestion && selectAnswer(currentQuestion.id, opt.key)}
                    className={`w-full flex items-start gap-3 p-4 rounded-xl border-2 transition-all text-left ${currentQuestion && answers[currentQuestion.id] === opt.key
                      ? 'border-[#1A237E] bg-blue-50'
                      : 'border-gray-200 bg-white hover:border-gray-300'
                      }`}
                  >
                    <span className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold shrink-0 mt-0.5 ${isSelected ? 'bg-[#1A237E] text-white' : 'bg-gray-100 text-gray-600'
                      }`}>
                      {opt.key}
                    </span>
                    <div className="flex-1 min-w-0">
                      {opt.value && (
                        <div className={`text-sm ${isSelected ? 'text-[#1A237E] font-semibold' : 'text-gray-700'}`}>
                          {renderQuestionText(opt.value)}
                        </div>
                      )}
                      {opt.image && (
                        <img src={getImageUrl(opt.image)} alt={`Option ${opt.key}`} className="mt-1 max-h-32 rounded border object-contain" />
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {answers[currentQuestion.id] && (
              <button
                onClick={() => clearAnswer(currentQuestion.id)}
                className="mt-3 text-[#D32F2F] text-xs font-bold flex items-center gap-1"
              >
                <span className="material-symbols-rounded text-[14px]">clear</span>
                Clear Response
              </button>
            )}
          </div>
        ) : (
          <div className="text-center py-8">
            <span className="material-symbols-rounded text-5xl text-gray-300">quiz</span>
            <p className="text-sm text-gray-400 mt-3">No questions available for this test</p>
          </div>
        )}
      </div>

      <div 
        className="bg-white border-t border-gray-200 px-4 pt-3 flex items-center justify-between flex-shrink-0 z-20"
        style={{ paddingBottom: 'max(env(safe-area-inset-bottom, 0px), 12px)' }}
      >
        <button
          onClick={() => setCurrentIndex(prev => Math.max(0, prev - 1))}
          disabled={currentIndex === 0}
          className={`flex items-center gap-1 px-4 py-2.5 rounded-lg text-xs font-bold ${currentIndex === 0 ? 'text-gray-300 bg-gray-50' : 'text-[#303F9F] bg-blue-50'
            }`}
        >
          <span className="material-symbols-rounded text-[16px]">chevron_left</span>
          Previous
        </button>

        {isFinalQuestionOfTest ? (
          <button
            onClick={() => setConfirmSubmit(true)}
            className="flex items-center gap-1 px-6 py-2.5 rounded-lg text-xs font-bold bg-[#D32F2F] text-white"
          >
            <span className="material-symbols-rounded text-[16px]">send</span>
            Submit
          </button>
        ) : isLastQuestionInSection && !isLastSection ? (
          <button
            onClick={handleNextSection}
            className="flex items-center gap-1 px-4 py-2.5 rounded-lg text-xs font-bold bg-[#1A237E] text-white"
          >
            Next Section
            <span className="material-symbols-rounded text-[16px]">chevron_right</span>
          </button>
        ) : (
          <button
            onClick={() => setCurrentIndex(prev => Math.min(displayQuestions.length - 1, prev + 1))}
            className="flex items-center gap-1 px-4 py-2.5 rounded-lg text-xs font-bold bg-[#1A237E] text-white"
          >
            Next
            <span className="material-symbols-rounded text-[16px]">chevron_right</span>
          </button>
        )}
      </div>

      {showBackModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-sm w-full shadow-xl">
            <div className="text-center mb-5">
              <div className="w-14 h-14 rounded-full bg-blue-100 flex items-center justify-center mx-auto mb-3">
                <span className="material-symbols-rounded text-[#1A237E] text-3xl">quiz</span>
              </div>
              {/* <h3 className="font-bold text-lg text-gray-800">Test chhod rahe ho?</h3> */}
            </div>
            <div className="flex flex-col gap-3">
              <button
                onClick={handleResumeTest}
                className="w-full py-3 rounded-xl bg-green-600 text-white text-sm font-bold"
              >
                Resume Test
              </button>
              <button
                onClick={async () => {
                  setShowBackModal(false);
                  await handleSubmit(false);
                }}
                disabled={submitting}
                className="w-full py-3 rounded-xl bg-red-600 text-white text-sm font-bold flex items-center justify-center gap-2"
              >
                {submitting ? (
                  <span className="material-symbols-rounded animate-spin text-[16px]">progress_activity</span>
                ) : 'Submit & Exit'}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmSubmit && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-sm w-full shadow-xl">
            <div className="text-center mb-4">
              <div className="w-14 h-14 rounded-full bg-amber-100 flex items-center justify-center mx-auto mb-3">
                <span className="material-symbols-rounded text-amber-600 text-3xl">warning</span>
              </div>
              <h3 className="font-bold text-lg text-gray-800">Submit Test?</h3>
              <p className="text-sm text-gray-500 mt-1">Are you sure you want to submit?</p>
            </div>

            <div className="bg-gray-50 rounded-xl p-3 mb-4 space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-gray-500">Answered</span>
                <span className="font-bold text-green-600">{answeredCount}</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-gray-500">Unanswered</span>
                <span className="font-bold text-[#D32F2F]">{remainingCount}</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-gray-500">Flagged</span>
                <span className="font-bold text-amber-600">{flaggedCount}</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-gray-500">Time Remaining</span>
                <span className="font-bold text-gray-700">{formatTime(timeLeft)}</span>
              </div>
            </div>

            <div className="flex gap-3">
              <button
                onClick={() => setConfirmSubmit(false)}
                className="flex-1 py-2.5 rounded-lg border border-gray-200 text-gray-600 text-sm font-bold"
              >
                Cancel
              </button>
              <button
                onClick={() => handleSubmit(false)}
                disabled={submitting}
                className="flex-1 py-2.5 rounded-lg bg-[#D32F2F] text-white text-sm font-bold flex items-center justify-center gap-1"
              >
                {submitting ? (
                  <span className="material-symbols-rounded animate-spin text-[16px]">progress_activity</span>
                ) : (
                  <>
                    <span className="material-symbols-rounded text-[16px]">send</span>
                    Submit
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Report Question Modal (during active test) */}
      {reportModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 bg-white">
              <h3 className="text-sm font-bold text-gray-800">Report Issue</h3>
              <button
                onClick={() => setReportModal(null)}
                className="text-gray-400 hover:text-black transition-colors"
              >
                <span className="material-symbols-rounded text-[20px]">close</span>
              </button>
            </div>

            <div className="p-6">
              <div className="bg-amber-50 border border-amber-100 rounded-xl p-3 mb-4">
                <p className="text-[11px] font-bold text-amber-800 uppercase tracking-wider mb-1">Question Content</p>
                <p className="text-[12px] text-amber-900 line-clamp-3 leading-relaxed">
                  {reportModal.question?.question || reportModal.question?.questionEn || reportModal.question?.text}
                </p>
              </div>

              <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-2">Select Issue Type</p>
              <div className="space-y-2 mb-4">
                {['Formatting Issue', 'Wrong Answer', 'Wrong Question', 'Image Hidden/Broken', 'Other'].map(issue => (
                  <button
                    key={issue}
                    onClick={() => setReportIssue(issue)}
                    className={`w-full text-left px-4 py-2.5 rounded-xl border text-[13px] transition-all ${reportIssue === issue
                      ? 'border-[#1A237E] bg-blue-50 text-[#1A237E] font-bold shadow-sm'
                      : 'border-gray-100 text-gray-600 hover:border-gray-200 hover:bg-gray-50'}`}
                  >
                    {issue}
                  </button>
                ))}
              </div>

              <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-2">Comment (Optional)</p>
              <textarea
                value={reportComment}
                onChange={(e) => setReportComment(e.target.value)}
                placeholder="Explain the issue in detail..."
                className="w-full h-24 p-3 bg-gray-50 border border-gray-100 rounded-xl text-[13px] mb-5 focus:outline-none focus:border-[#1A237E] focus:bg-white transition-all resize-none"
              />

              <div className="flex gap-3">
                <button
                  onClick={() => setReportModal(null)}
                  className="flex-1 py-3 rounded-xl border border-gray-100 text-gray-600 text-sm font-bold hover:bg-gray-50 transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleReportSubmit}
                  disabled={!reportIssue || reportingStatus}
                  className="flex-1 py-3 rounded-xl bg-[#1A237E] text-white text-sm font-bold flex items-center justify-center gap-2 shadow-lg shadow-blue-900/20 disabled:opacity-50 disabled:pointer-events-none active:scale-[0.98] transition-all"
                >
                  {reportingStatus ? (
                    <span className="material-symbols-rounded animate-spin text-[18px]">progress_activity</span>
                  ) : (
                    <>
                      <span className="material-symbols-rounded text-[18px]">send</span>
                      Submit
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default TestTaking;
