const express = require("express");
const exampleRoutes = require("./modules/example/example.routes");
const { readAuthConfig } = require('./modules/auth/auth.config');
const { createAuthRepository } = require('./modules/auth/auth.repository');
const { createGoogleProvider } = require('./modules/auth/google.provider');
const { createAuthRouter, createAuthHandlers } = require('./modules/auth/auth.routes');
const { createUsersRepository } = require('./modules/users/users.repository');
const { createUsersRouter } = require('./modules/users/users.routes');
const { createPetsRepository } = require('./modules/pets/pets.repository');
const { createPetsRouter } = require('./modules/pets/pets.routes');

const { createAdminRepository } = require('./modules/admin/admin.repository');
const { createAdminRouter } = require('./modules/admin/admin.routes');

const { createListingsRepository } = require('./modules/listings/listings.repository');
const { createListingsRouter } = require('./modules/listings/listings.routes');
const { createAvailabilityRepository } = require('./modules/availability/availability.repository');
const { createAvailabilityRouter } = require('./modules/availability/availability.routes');

const app = express();


app.get("/health", (req, res) => {
  res.json({ status: "healthy" });
});

app.get("/", (req, res) => {
  res.send("API running");
});

app.use("/api/examples", express.json({ limit: '16kb' }), exampleRoutes);

// Lazy pool access keeps importing the app independent of a live database.
const database = {
  query: (...args) => require('./db').query(...args),
  connect: (...args) => require('./db').connect(...args),
};
const authConfig = readAuthConfig();
const authDependencies = {
  config: authConfig,
  repository: createAuthRepository(database),
  google: createGoogleProvider(authConfig),
};
app.use('/api/auth', express.json({ limit: '16kb' }), createAuthRouter(authDependencies));
app.use('/api/users', createUsersRouter({
  repository: createUsersRepository(database),
  loadSession: createAuthHandlers(authDependencies).loadSession,
  csrf: createAuthHandlers(authDependencies).csrf,
}));

app.use('/api/pets', createPetsRouter({
  repository: createPetsRepository(database),
  loadSession: createAuthHandlers(authDependencies).loadSession,
  csrf: createAuthHandlers(authDependencies).csrf,
}));

app.use('/api/admin', createAdminRouter({
  repository: createAdminRepository(database),
  loadSession: createAuthHandlers(authDependencies).loadSession,
  csrf: createAuthHandlers(authDependencies).csrf,
}));

app.use('/api/listings', createAvailabilityRouter({
  repository: createAvailabilityRepository(database),
  loadSession: createAuthHandlers(authDependencies).loadSession,
  csrf: createAuthHandlers(authDependencies).csrf,
}));

app.use('/api/listings', createListingsRouter({
  repository: createListingsRepository(database),
  loadSession: createAuthHandlers(authDependencies).loadSession,
  csrf: createAuthHandlers(authDependencies).csrf,
}));

// Return 404 for endpoints that don't exist.
app.use((req, res) => {
  res.status(404).json({ error: "Not found" });
});

module.exports = app;
