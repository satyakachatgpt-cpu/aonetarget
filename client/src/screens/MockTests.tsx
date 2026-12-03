import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import StudentSidebar from '../components/StudentSidebar';
import { getAuthHeaders, invalidateCache, apiCache, cachedFetch, API_BASE_URL } from '../services/apiClient';

const preloadTestTaking = () => {
  import('./TestTaking').catch(() => {});
};

const isRealTest = (item: any) => {
  if (!item) return false;
  if (item.isSeries === true || item.isSeries === 'true') return false;
  if (item.status === 'inactive') return false;
  const hasChildren =
    (Array.isArray(item.tests) && item.tests.length > 0) ||
    (Array.isArray(item.children) && item.children.length > 0) ||
    (Array.isArray(item.subTests) && item.subTests.length > 0);
  if (hasChildren) return false;
  return Boolean(item.id || item._id);
};

const extractFinalTests = (data: any[]) => {
  const uniqueMap = new Map<string, any>();
  const traverse = (items: any[]) => {
    if (!Array.isArray(items)) return;
    items.forEach((item) => {
      if (Array.isArray(item.tests)) traverse(item.tests);
      if (Array.isArray(item.children)) traverse(item.children);
      if (Array.isArray(item.subTests)) traverse(item.subTests);
      if (isRealTest(item)) {
        const id = String(item.id || item._id || '');
        if (id && !uniqueMap.has(id)) {
          uniqueMap.set(id, item);
        }
      }
    });
  };
  traverse(data);
  return Array.from(uniqueMap.values());
};

const sortByOrderDesc = (a: any, b: any) => {
  const sortA = parseFloat(String(a.sortBy || '0')) || 0;
  const sortB = parseFloat(String(b.sortBy || '0')) || 0;
  if (sortB !== sortA) return sortB - sortA;
  return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime() ||
    String(b._id || b.id).localeCompare(String(a._id || a.id));
};

const buildEnrolledSet = (seriesData: any, enrolledRes: any, studentData: any) => {
  const alreadyEnrolled = new Set<string>();
  if (Array.isArray(seriesData)) {
    seriesData.filter((s: any) => s.isEnrolled && !s.isExpired).forEach((s: any) => {
      if (s.id) alreadyEnrolled.add(String(s.id));
      if (s._id) alreadyEnrolled.add(String(s._id));
    });
  }
  if (Array.isArray(enrolledRes)) {
    enrolledRes.forEach((c: any) => {
      if (!c || c.isExpired) return;
      if (typeof c === 'string') alreadyEnrolled.add(c);
      else {
        if (c.id) alreadyEnrolled.add(String(c.id));
        if (c._id) alreadyEnrolled.add(String(c._id));
        (c.content?.testSeries || []).forEach((tsId: any) => {
          if (tsId) alreadyEnrolled.add(String(tsId));
        });
      }
    });
  }
  if (Array.isArray(studentData?.enrolledCourses)) {
    studentData.enrolledCourses.forEach((cid: any) => {
      if (cid) alreadyEnrolled.add(String(cid));
    });
  }
  return alreadyEnrolled;
};

const isSeriesFree = (series: any) =>
  !series?.price ||
  Number(series.price) === 0 ||
  series.isFree === true ||
  series.free === true ||
  String(series.price).toLowerCase() === 'free';

interface CourseGroup {
  courseId: string;
  courseName: string;
  tests: any[];
}

interface MockTestsProps {
  categoryFilter?: string;    // e.g. 'Mock-Test'
  categoryTitle?: string;     // e.g. 'MOCK TEST'
  onBack?: () => void;        // override back button
}

const MockTests: React.FC<MockTestsProps> = ({ categoryFilter, categoryTitle, onBack: propOnBack }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const initialHydration = React.useMemo(() => {
    let studentData: any = null;
    try {
      const raw = localStorage.getItem('studentData');
      if (raw) studentData = JSON.parse(raw);
    } catch { }

    const sId = studentData?.id || studentData?._id || '';
    const searchParams = new URLSearchParams(location.search);
    const categoryParam = (categoryFilter || searchParams.get('category') || searchParams.get('categoryId') || '').toLowerCase().trim();
    const cacheKey = `mocktests_cache_${sId || 'guest'}_${categoryParam || 'all'}`;

    let hydratedTests: any[] = [];
    let hydratedSeries: any[] = [];
    let hydratedEnrolled = new Set<string>();
    let hasCache = false;

    try {
      const ssRaw = sessionStorage.getItem(cacheKey);
      if (ssRaw) {
        const parsed = JSON.parse(ssRaw);
        if (Array.isArray(parsed?.testSeries)) {
          hydratedTests = Array.isArray(parsed.tests) ? parsed.tests : [];
          hydratedSeries = parsed.testSeries;
          hydratedEnrolled = new Set<string>(Array.isArray(parsed.enrolledIds) ? parsed.enrolledIds : []);
          hasCache = hydratedSeries.length > 0 || hydratedTests.length > 0;
        }
      }
    } catch { }

    if (!hasCache) {
      try {
        const cachedTests = apiCache[`${API_BASE_URL}/tests`]?.data;
        const seriesKey = Object.keys(apiCache).find(k => k.includes('/test-series'));
        const cachedSeries = seriesKey ? apiCache[seriesKey]?.data : null;
        const cachedEnrolled = sId ? apiCache[`${API_BASE_URL}/students/${sId}/courses`]?.data : null;

        if (Array.isArray(cachedSeries) && cachedSeries.length > 0) {
          let filteredSeries = cachedSeries;
          if (categoryParam) {
            filteredSeries = filteredSeries.filter((s: any) => {
              const sCatId = String(s.categoryId || '').toLowerCase().trim();
              const sCatName = String(s.categoryName || '').toLowerCase().trim();
              const sCategory = String(s.category || '').toLowerCase().trim();
              return sCatId === categoryParam || sCatName === categoryParam || sCategory === categoryParam;
            });
          }
          hydratedSeries = [...filteredSeries].sort(sortByOrderDesc);
          hydratedTests = Array.isArray(cachedTests) ? extractFinalTests(cachedTests).sort(sortByOrderDesc) : [];
          hydratedEnrolled = buildEnrolledSet(cachedSeries, cachedEnrolled, studentData);
          hasCache = hydratedSeries.length > 0;
        }
      } catch { }
    }

    let initialActiveSeries: any | null = null;
    let initialView: 'series' | 'tests' = 'series';
    let initialIsEnrolled = false;
    let initialEnrollmentStatus = 'not_enrolled';

    if (!categoryFilter && hydratedSeries.length > 0) {
      const querySeriesId = searchParams.get('seriesId');
      const stateSeries = (location.state as any)?.series;
      const stateSeriesId = (location.state as any)?.seriesId;
      const targetId = querySeriesId || stateSeriesId || stateSeries?._id || stateSeries?.id;
      if (targetId) {
        const found = hydratedSeries.find(ts => String(ts._id || ts.id) === String(targetId));
        if (found) {
          initialActiveSeries = found;
          initialView = 'tests';
          const sid = String(found.id || found._id);
          const preEnrolled = hydratedEnrolled.has(sid);
          if (isSeriesFree(found) || preEnrolled) {
            initialIsEnrolled = true;
            initialEnrollmentStatus = found.isExpired ? 'expired' : 'active';
          } else {
            initialEnrollmentStatus = found.isExpired ? 'expired' : 'not_enrolled';
          }
        }
      }
    }

    return {
      studentData,
      cacheKey,
      tests: hydratedTests,
      testSeries: hydratedSeries,
      enrolledSeriesIds: hydratedEnrolled,
      hasCache,
      activeSeries: initialActiveSeries,
      currentView: initialView,
      isEnrolled: initialIsEnrolled,
      enrollmentStatus: initialEnrollmentStatus,
    };
  }, []);

  const [student, setStudent] = useState<any>(initialHydration.studentData);
  const [tests, setTests] = useState<any[]>(initialHydration.tests);
  const [testSeries, setTestSeries] = useState<any[]>(initialHydration.testSeries);
  const [loading, setLoading] = useState<boolean>(!initialHydration.hasCache);
  const [selectedCourse, setSelectedCourse] = useState<string>('all');
  const [currentView, setCurrentView] = useState<'series' | 'tests'>(initialHydration.currentView);
  const [activeSeries, setActiveSeries] = useState<any | null>(initialHydration.activeSeries);
  const [isEnrolled, setIsEnrolled] = useState(initialHydration.isEnrolled);
  const [enrollmentStatus, setEnrollmentStatus] = useState<string>(initialHydration.enrollmentStatus);
  const [enrolling, setEnrolling] = useState(false);
  const [enrolledSeriesIds, setEnrolledSeriesIds] = useState<Set<string>>(initialHydration.enrolledSeriesIds);
  const [seriesTestsMap, setSeriesTestsMap] = useState<Record<string, any[]>>({});
  const [seriesTestsLoading, setSeriesTestsLoading] = useState<boolean>(
    Boolean(initialHydration.activeSeries && initialHydration.tests.length === 0)
  );
  const activeSeriesIdRef = React.useRef<string | null>(
    initialHydration.activeSeries ? String(initialHydration.activeSeries.id || initialHydration.activeSeries._id) : null
  );

  useEffect(() => {
    const storedStudent = localStorage.getItem('studentData');
    if (storedStudent) {
      const studentData = JSON.parse(storedStudent);
      setStudent(studentData);
      fetchData();
    } else {
      sessionStorage.setItem('postLoginRedirect', location.pathname + location.search);
      navigate('/student-login', { state: { from: location.pathname + location.search } });
    }
  }, []);

  // Preload TestTaking chunk when idle so START TEST opens immediately
  useEffect(() => {
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      const idleId = (window as any).requestIdleCallback(preloadTestTaking, { timeout: 1500 });
      return () => (window as any).cancelIdleCallback?.(idleId);
    }
    const timer = setTimeout(preloadTestTaking, 400);
    return () => clearTimeout(timer);
  }, []);

  const fetchData = async () => {
    try {
      const storedStudent = localStorage.getItem('studentData');
      const studentData = storedStudent ? JSON.parse(storedStudent) : null;
      const sId = studentData?.id || studentData?._id;

      const seriesUrl = `${API_BASE_URL}/test-series${sId ? `?studentId=${encodeURIComponent(String(sId))}` : ''}`;
      const [testsResult, seriesResult, enrolledResult] = await Promise.allSettled([
        cachedFetch(`${API_BASE_URL}/tests`, 25000),
        cachedFetch(seriesUrl, 25000),
        sId
          ? cachedFetch(`${API_BASE_URL}/students/${sId}/courses`, 25000).catch(() => [])
          : Promise.resolve([])
      ]);

      let finalTests: any[] | null = null;
      if (testsResult.status === 'fulfilled' && Array.isArray(testsResult.value)) {
        const extracted = extractFinalTests(testsResult.value).sort(sortByOrderDesc);
        finalTests = extracted;
        setTests(prev => {
          const map = new Map<string, any>();
          extracted.forEach((t: any) => map.set(String(t.id || t._id), t));
          prev.forEach((t: any) => {
            const tid = String(t.id || t._id || '');
            if (tid && !map.has(tid)) map.set(tid, t);
          });
          return Array.from(map.values()).sort(sortByOrderDesc);
        });
      }

      const seriesData = seriesResult.status === 'fulfilled' ? seriesResult.value : null;
      const enrolledRes = enrolledResult.status === 'fulfilled' ? enrolledResult.value : [];

      const searchParams = new URLSearchParams(location.search);
      const categoryParam = (categoryFilter || searchParams.get('category') || searchParams.get('categoryId') || '').toLowerCase().trim();
      let sortedSeries: any[] | null = null;
      if (Array.isArray(seriesData)) {
        let finalSeries = seriesData;
        if (categoryParam) {
          finalSeries = finalSeries.filter((s: any) => {
            const sCatId = String(s.categoryId || '').toLowerCase().trim();
            const sCatName = String(s.categoryName || '').toLowerCase().trim();
            const sCategory = String(s.category || '').toLowerCase().trim();
            return sCatId === categoryParam || sCatName === categoryParam || sCategory === categoryParam;
          });
        }
        sortedSeries = [...finalSeries].sort(sortByOrderDesc);
        setTestSeries(sortedSeries);
      }

      const alreadyEnrolled = buildEnrolledSet(seriesData, enrolledRes, studentData);
      setEnrolledSeriesIds(alreadyEnrolled);

      if (finalTests !== null && sortedSeries !== null) {
        try {
          const cacheKey = `mocktests_cache_${sId || 'guest'}_${categoryParam || 'all'}`;
          sessionStorage.setItem(cacheKey, JSON.stringify({
            tests: finalTests,
            testSeries: sortedSeries,
            enrolledIds: Array.from(alreadyEnrolled)
          }));
        } catch { }
      }
    } catch (error) {
      console.error('Error fetching data:', error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // Embedded mode (categoryFilter prop diya hai) me URL se auto-open mat karo
    // Warna navigate se naya remount hoga aur first click pe detail nahi khulega
    if (categoryFilter) return;
    if (!loading && testSeries.length > 0) {
      const searchParams = new URLSearchParams(location.search);
      const querySeriesId = searchParams.get('seriesId');
      const stateSeries = location.state?.series;
      const stateSeriesId = location.state?.seriesId;
      const targetId = querySeriesId || stateSeriesId || stateSeries?._id || stateSeries?.id;
      
      if (targetId) {
        const found = testSeries.find(ts => String(ts._id || ts.id) === String(targetId));
        if (found) {
          handleSeriesClick(found, false);
        }
      }
    }
  }, [loading, testSeries, location.search, location.state]);

  const checkEnrollment = async (series: any) => {
    if (!student) return;
    // --- Robust Free Series Detection ---
    const isFree = !series.price || 
                   Number(series.price) === 0 || 
                   series.isFree === true || 
                   series.free === true || 
                   String(series.price).toLowerCase() === 'free';

    if (isFree) {
      setIsEnrolled(true);
      setEnrollmentStatus(series.isExpired ? 'expired' : 'active');
      return;
    }
    try {
      const seriesId = series.id || series._id;
      const data = await cachedFetch(`${API_BASE_URL}/students/${student.id || student._id}/enrolled/${seriesId}`, 20000);
      if (data) {
        setIsEnrolled(data.enrolled || false);
        setEnrollmentStatus(data.status || (data.isExpired ? 'expired' : (data.enrolled ? 'active' : 'not_enrolled')));
        if (data.enrolled) {
          setEnrolledSeriesIds(prev => new Set([...prev, String(seriesId)]));
        }
      }
    } catch (e) {
      setIsEnrolled(false);
      setEnrollmentStatus('not_enrolled');
    }
  };

  const handleSeriesClick = async (series: any, updateUrl: boolean = true) => {
    const isActuallyExpired = getSeriesExpiryStatus(series);
    if (isActuallyExpired) {
      toast.error('This test series has expired.');
      return;
    }
    setActiveSeries(series);
    const seriesId = String(series.id || series._id);
    activeSeriesIdRef.current = seriesId;
    // Agar embedded mode hai (categoryFilter prop diya hai), navigate mat karo
    // Sirf state update karo — component wahi rahega, detail view in-place khulega
    if (updateUrl && !categoryFilter) {
      navigate(`/mock-tests?seriesId=${seriesId}`, { replace: true });
    }
    const preEnrolled = enrolledSeriesIds.has(seriesId);
    
    // --- Robust Free Series Detection ---
    const isFree = !series.price || 
                   Number(series.price) === 0 || 
                   series.isFree === true || 
                   series.free === true || 
                   String(series.price).toLowerCase() === 'free';

    if (isFree) {
      setIsEnrolled(true);
      setEnrollmentStatus(series.isExpired ? 'expired' : 'active');
    } else {
      setIsEnrolled(preEnrolled);
      setEnrollmentStatus(series.isExpired ? 'expired' : (preEnrolled ? 'active' : 'not_enrolled'));
    }
    setCurrentView('tests');

    const currentSeriesTests = getSeriesTests(series);
    const expectedCount = Number(series.totalTests) || 0;
    if (currentSeriesTests.length === 0 || (expectedCount > 0 && currentSeriesTests.length < expectedCount)) {
      setSeriesTestsLoading(true);
      cachedFetch(`${API_BASE_URL}/tests?seriesId=${encodeURIComponent(seriesId)}`, 25000)
        .then((seriesTestsData) => {
          if (Array.isArray(seriesTestsData) && seriesTestsData.length > 0) {
            const extracted = extractFinalTests(seriesTestsData).sort(sortByOrderDesc);
            if (extracted.length > 0) {
              setSeriesTestsMap(prev => ({ ...prev, [seriesId]: extracted }));
              setTests(prev => {
                const map = new Map<string, any>();
                prev.forEach((t: any) => {
                  const tid = String(t.id || t._id || '');
                  if (tid) map.set(tid, t);
                });
                extracted.forEach((t: any) => {
                  const tid = String(t.id || t._id || '');
                  if (tid) map.set(tid, t);
                });
                return Array.from(map.values()).sort(sortByOrderDesc);
              });
            }
          }
        })
        .catch(() => {})
        .finally(() => {
          if (activeSeriesIdRef.current === seriesId) {
            setSeriesTestsLoading(false);
          }
        });
    } else {
      setSeriesTestsLoading(false);
    }

    // Refresh status from server to be sure
    await checkEnrollment(series);
  };

  const handleEnroll = async () => {
    if (!student || !activeSeries) return;
    setEnrolling(true);
    try {
      const seriesId = activeSeries.id || activeSeries._id;
      const res = await fetch(`${API_BASE_URL}/students/${student.id || student._id}/enroll`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        body: JSON.stringify({ courseId: seriesId })
      });

      if (res.ok) {
        setIsEnrolled(true);
        setEnrollmentStatus('active');
        setEnrolledSeriesIds(prev => new Set([...prev, String(seriesId)]));
        invalidateCache('/enrolled/');
        invalidateCache('/courses');
        invalidateCache('/test-series');
        alert('Enrolled successfully!');
      }
    } catch (e) {
      alert('Enrollment failed');
    } finally {
      setEnrolling(false);
    }
  };

  const handleBuyNow = () => {
    if (!activeSeries) return;
    navigate(`/checkout/${activeSeries.id || activeSeries._id}`);
  };

  const getTestStatus = (test: any) => {
    const now = new Date();
    const openDate = test.openDate ? new Date(test.openDate) : null;
    const closeDate = test.closeDate ? new Date(test.closeDate) : null;
    if (openDate && now < openDate) return 'upcoming';
    if (closeDate && now > closeDate) return 'expired';
    return 'live';
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'upcoming': return { label: 'Upcoming', bg: 'bg-amber-100', text: 'text-amber-700', icon: 'schedule' };
      case 'live': return { label: 'Live', bg: 'bg-green-100', text: 'text-green-700', icon: 'play_circle' };
      case 'expired': return { label: 'Expired', bg: 'bg-rose-100', text: 'text-rose-700', icon: 'lock_clock' };
      case 'completed': return { label: 'Completed', bg: 'bg-gray-100', text: 'text-gray-500', icon: 'check_circle' };
      default: return { label: 'Available', bg: 'bg-blue-100', text: 'text-blue-700', icon: 'info' };
    }
  };

  const getSeriesExpiryStatus = (series: any) => {
    if (series.isExpired) return true;
    const mode = series.expiryMode;
    const val = series.validity;
    if (mode === 'End Date' && val) {
      const parts = val.split('-');
      let dateStr = val;
      if (parts.length === 3 && parts[2].length === 4) {
        dateStr = `${parts[2]}-${parts[1]}-${parts[0]}`;
      }
      const expiry = new Date(dateStr);
      expiry.setHours(23, 59, 59, 999);
      return new Date() > expiry;
    }
    return false;
  };

  const handleBack = () => {
    if (currentView === 'tests') {
      activeSeriesIdRef.current = null;
      setCurrentView('series');
      setActiveSeries(null);
      setSeriesTestsLoading(false);
    } else {
      if (propOnBack) {
        propOnBack();
      } else if (window.history.length > 1) {
        navigate(-1);
      } else {
        navigate('/', { replace: true });
      }
    }
  };

  useEffect(() => {
    const handleMockBackEvent = (e: CustomEvent) => {
      if (currentView === 'tests') {
        e.preventDefault();
        handleBack();
      }
    };
    window.addEventListener('app:mocktests-back' as any, handleMockBackEvent);
    return () => window.removeEventListener('app:mocktests-back' as any, handleMockBackEvent);
  }, [currentView]);

  const getSeriesTests = (series: any) => {
    if (!series) return [];
    const seriesIds = new Set(
      [series.id, series._id, series.slug].filter(Boolean).map(String)
    );
    const explicitTestIds = new Set<string>();
    if (Array.isArray(series.testIds)) {
      series.testIds.forEach((tid: any) => tid && explicitTestIds.add(String(tid)));
    }
    if (Array.isArray(series.tests)) {
      series.tests.forEach((st: any) => {
        const tid = typeof st === 'string' ? st : (st?.id || st?._id);
        if (tid) explicitTestIds.add(String(tid));
      });
    }

    const matchedMap = new Map<string, any>();
    tests.forEach(t => {
      const tId = String(t.id || t._id || '');
      if (seriesIds.has(tId) && (t.isSeries === true || t.isSeries === 'true')) return;
      const isMatch =
        (t.testSeriesId && seriesIds.has(String(t.testSeriesId))) ||
        (t.seriesId && seriesIds.has(String(t.seriesId))) ||
        (t.courseId && seriesIds.has(String(t.courseId))) ||
        (Array.isArray(t.courseIds) && t.courseIds.some((cid: any) => seriesIds.has(String(cid)))) ||
        (Array.isArray(t.testSeries) && t.testSeries.some((tsId: any) => seriesIds.has(String(tsId)))) ||
        (tId && explicitTestIds.has(tId));
      if (isMatch && tId) matchedMap.set(tId, t);
    });

    seriesIds.forEach(sid => {
      const directList = seriesTestsMap[sid];
      if (Array.isArray(directList)) {
        directList.forEach(t => {
          const tId = String(t.id || t._id || '');
          if (tId && !matchedMap.has(tId)) matchedMap.set(tId, t);
        });
      }
    });

    if (matchedMap.size > 0) return Array.from(matchedMap.values()).sort(sortByOrderDesc);
    if (Array.isArray(series.tests) && series.tests.length > 0 && typeof series.tests[0] === 'object') {
      return series.tests.filter((st: any) => !st?.isSeries);
    }
    return [];
  };

  return (
    <div className="min-h-screen bg-surface-100 pb-20">
      <StudentSidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} student={student} />

      <header className="sticky top-0 z-40 bg-gradient-to-br from-primary-800 via-primary-600 to-primary-400 text-white pt-4 pb-5 px-4 overflow-hidden shadow-md">
        <div className="absolute top-0 right-0 w-40 h-40 bg-white/5 rounded-full -translate-y-1/2 translate-x-1/2"></div>
        <div className="absolute bottom-0 left-0 w-24 h-24 bg-white/5 rounded-full translate-y-1/2 -translate-x-1/2"></div>
        <div className="relative flex items-center gap-4">
          <button onClick={handleBack} className="p-2.5 rounded-2xl glass-dark transition-all duration-200 active:scale-[0.97]">
            <span className="material-symbols-rounded text-[22px]">arrow_back</span>
          </button>
          <div className="flex-1">
            <h1 className="text-xl font-bold tracking-tight">
              {currentView === 'series' ? (categoryTitle || 'Test Series') : (activeSeries?.title || activeSeries?.name || 'Tests')}
            </h1>
            <p className="text-xs text-white/60 mt-1 font-medium">
              {currentView === 'series'
                ? `${testSeries.length} series available`
                : seriesTestsLoading && getSeriesTests(activeSeries).length === 0
                  ? 'Loading tests...'
                  : `${getSeriesTests(activeSeries).length} tests in this series`}
            </p>
          </div>
          <div className="w-10 h-10 rounded-2xl bg-white/10 flex items-center justify-center">
            <span className="material-symbols-rounded text-[22px]">{currentView === 'series' ? 'style' : 'quiz'}</span>
          </div>
        </div>
      </header>

      <div className="p-4">
        {loading ? (
          <div className="space-y-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="skeleton h-36 w-full" style={{ animationDelay: `${i * 0.15}s` }}></div>
            ))}
          </div>
        ) : currentView === 'series' ? (
          <div className="grid grid-cols-2 gap-4">
            {testSeries.map((series, idx) => (
              <div
                key={series.id || series._id || idx}
                onClick={() => handleSeriesClick(series)}
                className={`card-premium p-4 rounded-3xl border border-gray-100 cursor-pointer hover:-translate-y-1 transition-all duration-300 group ${getSeriesExpiryStatus(series) ? 'opacity-50 grayscale-[0.5]' : ''}`}
              >
                <div className="w-12 h-12 bg-primary-50 rounded-2xl flex items-center justify-center mb-4 group-hover:bg-primary-100 transition-colors">
                  <span className="material-symbols-rounded text-primary text-2xl">style</span>
                </div>
                <h4 className="font-bold text-[14px] text-gray-800 leading-tight line-clamp-2 min-h-[36px]">{series.title || series.name}</h4>
                <div className="flex items-center gap-1.5 mt-2">
                  <span className="text-[11px] text-gray-400 flex items-center gap-1">
                    <span className="material-symbols-rounded text-[12px]">description</span>
                    {getSeriesTests(series).length || Number(series.totalTests) || (Array.isArray(series.tests) ? series.tests.length : 0)} Tests
                  </span>
                </div>
                <div className="mt-3 pt-3 border-t border-gray-50 flex items-center justify-between">
                  <span className="text-[10px] text-gray-400 font-bold uppercase tracking-wider">{series.categoryName || series.category || 'General'}</span>
                  {getSeriesExpiryStatus(series) ? (
                    <span className="text-[11px] font-black text-rose-600 bg-rose-50 px-2 py-0.5 rounded-lg flex items-center gap-1">
                      <span className="material-symbols-rounded text-[12px]">lock_clock</span>
                      Expired
                    </span>
                  ) : (series.isDirect || series.isEnrolled || enrolledSeriesIds.has(String(series.id || '')) || enrolledSeriesIds.has(String(series._id || ''))) ? (
                    <span className="text-[11px] font-black text-green-600 bg-green-50 px-2 py-0.5 rounded-lg">✓ Open</span>
                  ) : series.isIncluded ? (
                    <span className="text-[11px] font-black text-blue-600 bg-blue-50 px-2 py-0.5 rounded-lg">✓ Included</span>
                  ) : series.price > 0 ? (
                    <span className="text-[11px] font-black text-primary bg-primary-50 px-2 py-0.5 rounded-lg">₹{series.price}</span>
                  ) : (
                    <span className="text-[11px] font-black text-green-600 bg-green-50 px-2 py-0.5 rounded-lg">FREE</span>
                  )}
                </div>
              </div>
            ))}
            {testSeries.length === 0 && (
              <div className="col-span-2 text-center py-20 text-gray-400">No test series available</div>
            )}
          </div>
        ) : (
          <>
            {/* Access/Buy Logic */}
            {enrollmentStatus === 'expired' ? (
              <div className="card-premium p-6 bg-[#2D0D0D] border-red-500/20 mb-6">
                <div className="flex items-center gap-4 mb-6">
                  <div className="w-14 h-14 bg-red-600/20 rounded-2xl flex items-center justify-center shadow-lg shadow-red-500/10 text-red-500">
                    <span className="material-symbols-rounded text-3xl">lock_clock</span>
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-white">Access Expired</h3>
                    <p className="text-sm text-red-200/60">Your validity period for this series has ended.</p>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <button
                    onClick={handleBuyNow}
                    className="flex-1 bg-red-600 text-white py-4 rounded-2xl text-sm font-bold shadow-xl shadow-red-600/20 active:scale-95 transition-all"
                  >
                    Renew Access
                  </button>
                </div>
              </div>
            ) : Number(activeSeries?.price) > 0 && !isEnrolled ? (
              <div className="card-premium p-6 bg-gradient-to-br from-indigo-50 to-white border-indigo-100 mb-6">
                <div className="flex items-center gap-4 mb-6">
                  <div className="w-14 h-14 bg-indigo-600 rounded-2xl flex items-center justify-center shadow-lg shadow-indigo-200">
                    <span className="material-symbols-rounded text-white text-3xl">shopping_cart</span>
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-gray-900">Unlock this Series</h3>
                    <p className="text-sm text-gray-500">Buy now to access all {getSeriesTests(activeSeries).length} tests</p>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <div className="flex flex-col">
                    <span className="text-xs text-gray-400 font-bold uppercase tracking-wider">Price</span>
                    <span className="text-2xl font-black text-indigo-600">₹{Number(activeSeries?.price) || 0}</span>
                  </div>
                  <button
                    onClick={handleBuyNow}
                    className="flex-1 btn-primary py-4 rounded-2xl text-sm font-bold shadow-xl shadow-primary/20 active:scale-95 transition-all"
                  >
                    Buy Now
                  </button>
                </div>
              </div>
            ) : null}

            {/* Tests inside this series listed one by one */}
            <div className="space-y-4">
              {seriesTestsLoading && getSeriesTests(activeSeries).length === 0 ? (
                Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="skeleton h-36 w-full" style={{ animationDelay: `${i * 0.15}s` }}></div>
                ))
              ) : getSeriesTests(activeSeries).length > 0 ? (
                getSeriesTests(activeSeries).map((test: any, tIdx: number) => {
                  const status = getTestStatus(test);
                  const badge = getStatusBadge(status);
                  const canAttempt = enrollmentStatus !== 'expired' && (!Number(activeSeries?.price) || isEnrolled);
                  return (
                    <div key={test.id || test._id || tIdx} className="card-premium p-4 animate-fade-in-up" style={{ animationDelay: `${tIdx * 0.05}s` }}>
                      <div className="flex items-center justify-between mb-2.5">
                        <div className="flex flex-col gap-1">
                          <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold flex items-center gap-1 w-fit ${badge.bg} ${badge.text}`}>
                            <span className="material-symbols-rounded text-[12px]">{badge.icon}</span>
                            {badge.label}
                          </span>
                          {status === 'upcoming' && test.openDate && (
                            <span className="text-[10px] text-indigo-500 font-bold ml-1">
                              Starts: {new Date(test.openDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, {new Date(test.openDate).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })}
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] text-gray-400 font-bold uppercase">{test.subject || 'Test'}</span>
                      </div>
                      <h4 className="font-bold text-[15px] text-gray-900 leading-snug">{test.title || test.name}</h4>
                      <div className="flex items-center gap-4 mt-3 text-[11px] text-gray-400 font-bold uppercase tracking-wider">
                        <span className="flex items-center gap-1">
                          <span className="material-symbols-rounded text-base text-gray-300">help</span>
                          {(Array.isArray(test.questions) ? test.questions.length : (Number(test.questions) || test.totalQuestions || test.numberOfQuestions || test.totalQuestionsCount || 0))} Qs
                        </span>
                        <span className="flex items-center gap-1">
                          <span className="material-symbols-rounded text-base text-gray-300">timer</span>
                          {test.duration || 0} Min
                        </span>
                      </div>
                      {canAttempt ? (
                        <button
                          onMouseEnter={preloadTestTaking}
                          onTouchStart={preloadTestTaking}
                          onClick={() => {
                            if (status === 'expired') {
                              toast.error('This test has expired.');
                              return;
                            }
                            if (status !== 'upcoming') {
                              const sId = activeSeries?.id || activeSeries?._id;
                              navigate(`/test/${test.id || test._id}`, { 
                                state: { 
                                  seriesId: sId,
                                  from: sId ? `/mock-tests?seriesId=${sId}` : '/mock-tests'
                                } 
                              });
                            }
                          }}
                          disabled={status === 'upcoming'}
                          className={`w-full mt-4 py-3.5 rounded-2xl text-xs font-black uppercase tracking-widest shadow-lg transition-all active:scale-95 ${status === 'upcoming' || status === 'expired' ? 'bg-gray-100 text-gray-300 shadow-none' : 'bg-primary text-white shadow-primary/20'
                            }`}
                        >
                          {status === 'expired' ? 'Expired' : status === 'upcoming' ? `Starts at ${new Date(test.openDate).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })}` : 'Start Test'}
                        </button>
                      ) : (
                        <button
                          onClick={handleBuyNow}
                          className="w-full mt-4 py-3.5 rounded-2xl text-xs font-black uppercase tracking-widest transition-all active:scale-95 flex items-center justify-center gap-1.5 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-100 shadow-sm"
                        >
                          <span className="material-symbols-rounded text-sm">lock</span>
                          Unlock to Attempt
                        </button>
                      )}
                    </div>
                  );
                })
              ) : (
                <div className="text-center py-20 bg-white rounded-3xl border border-dashed border-gray-200">
                  <span className="material-symbols-rounded text-5xl text-gray-100 mb-4">folder_open</span>
                  <p className="text-sm font-bold text-gray-400 uppercase tracking-widest">No tests in this series</p>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default MockTests;
