// LOCAL DEMO ONLY. A stand-in OIDC identity provider so you can try single
// sign-on before wiring up a real one. It signs in a fixed demo user without
// asking for a password. Never expose it to a network.
import { Events, OAuth2Server } from "oauth2-mock-server";

const port = Number(process.env.DEMO_IDP_PORT) || 9000;
const user = {
  sub: process.env.DEMO_USER_SUB || "demo-user-1",
  email: process.env.DEMO_USER_EMAIL || "dana@demo.example",
  name: process.env.DEMO_USER_NAME || "Dana Demo",
};

const server = new OAuth2Server();
await server.issuer.keys.generate("RS256");

server.service.on(Events.BeforeTokenSigning, (token) => {
  Object.assign(token.payload, user, { email_verified: true });
});
server.service.on(Events.BeforeUserinfo, (response) => {
  response.body = user;
});

await server.start(port, "127.0.0.1");
console.log(`Demo identity provider: ${server.issuer.url}  (signs everyone in as ${user.email})`);
