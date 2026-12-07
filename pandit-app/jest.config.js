// Behavioral test harness for the pandit (partner) app. Uses the jest-expo preset so
// React Native / Expo modules transform and resolve the same way they do in the
// app bundle. Tests live in src/**/__tests__ and exercise real module behavior
// (networking, auth rotation, hook lifecycles) against a mocked fetch / storage,
// not mocked success responses or typechecking alone.
module.exports = {
  preset: "jest-expo",
  setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],
  testMatch: ["**/src/**/__tests__/**/*.test.ts?(x)"],
  clearMocks: true,
  // The app source only; coverage is advisory, not enforced here.
  collectCoverageFrom: ["src/lib/**/*.ts", "src/hooks/**/*.ts", "src/services/**/*.ts"],
};
