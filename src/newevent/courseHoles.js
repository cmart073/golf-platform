// A nine-hole course has nine holes to play. That is the course's doing, so
// it goes away with the course: picking an 18-hole one instead gives back what
// was there before. What somebody picks themselves stays (FL-103).
export const fitHoles = (d) => (d.courseHoleCount && d.courseHoleCount < d.holes ? { ...d, holes: 9, holesBefore: d.holes } : d);
export const pickHoles = (d, holes) => ({ ...d, holes, holesBefore: null });
export const noCourse = (d) => ({
  ...d, courseId: '', courseName: '', coursePars: null, courseHcp: null, courseYards: null, courseMeta: null, courseHoleCount: null,
  parsConfirmed: false, parsDirty: false, parsChecked: false, holes: d.holesBefore || d.holes, holesBefore: null,
});
