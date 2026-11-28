const express = require('express');
const cors = require('cors');
const path = require('path');
const { WebSocketServer } = require('ws');

const app = express();

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(process.cwd(), 'public')));

app.get('/admin', (req, res) => {
  res.sendFile(path.join(process.cwd(), 'public', 'admin.html'));
});

// --- State ---
let answers = {
  'Test': '123456789',
  1: '123456789',
  2: '123456789'
};

let currentRound = 'Test';

let submissions = {
  'Test': [],
  1: [],
  2: []
};

let adminClients = new Set();
let teamClients = new Map();
let knownTeams = new Set();

// API
app.get('/api/state', (req, res) => {
  res.json({ currentRound });
});

app.get('/api/submissions', (req, res) => {
  res.json({ submissions, answers, currentRound });
});

// --- Poengtavle ---
app.get('/api/scoreboard', (req, res) => {
  let teamScores = {};

  for (let round = 1; round <= 2; round++) {
    const roundSubs = submissions[round] || [];
    const correctSubs = roundSubs.filter(s => s.correct);

    correctSubs.forEach((sub, index) => {
      const team = sub.team;

      if (!teamScores[team]) {
        teamScores[team] = {
          team: team,
          rounds: { 1: 0, 2: 0 },
          total: 0
        };
      }

      let points = 5;
      if (index === 0) points = 10;
      else if (index === 1) points = 9;
      else if (index === 2) points = 8;
      else if (index === 3) points = 7;
      else if (index === 4) points = 6;

      teamScores[team].rounds[round] = points;
    });
  }

  knownTeams.forEach((teamName) => {
    if (!teamScores[teamName]) {
      teamScores[teamName] = {
        team: teamName,
        rounds: { 1: 0, 2: 0 },
        total: 0
      };
    }
  });

  const scoreboardArray = Object.values(teamScores).map(teamData => {
    const total = Object.values(teamData.rounds).reduce((sum, p) => sum + p, 0);
    return {
      ...teamData,
      total
    };
  });

  scoreboardArray.sort((a, b) => b.total - a.total);

  res.json(scoreboardArray);
});

const PORT = process.env.PORT || 8347;

const server = app.listen(PORT, () => {
  console.log(`Server kjører på port ${PORT}`);
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  let registeredTeam = null;

  ws.on('message', (message) => {
    try {
      const msg = JSON.parse(message);

      if (msg.type === 'register_admin') {
        adminClients.add(ws);
        ws.send(JSON.stringify({
          type: 'init',
          answers,
          submissions,
          currentRound
        }));
      }

      if (msg.type === 'register_team') {
        const name = String(msg.teamName || '').trim().slice(0, 30);
        if (!name) return;

        registeredTeam = name;
        teamClients.set(registeredTeam, ws);
        knownTeams.add(registeredTeam);

        const solved = Object.keys(submissions).filter(r =>
          submissions[r].some(s => s.team === registeredTeam && s.correct)
        );

        ws.send(JSON.stringify({
          type: 'registered',
          teamName: registeredTeam,
          solved
        }));

        ws.send(JSON.stringify({
          type: 'round',
          round: currentRound
        }));
      }

      if (msg.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong' }));
      }

      if (msg.type === 'submit') {
        const { round, answer } = msg;

        if (!registeredTeam || !round || !answer || !submissions[round]) return;

        if (submissions[round].some(s => s.team === registeredTeam && s.correct)) {
          ws.send(JSON.stringify({
            type: 'result',
            correct: true,
            answer: answers[round],
            round,
            already: true
          }));
          return;
        }

        const correct = answer.trim() === answers[round];
        const time = new Date().toLocaleTimeString('no-NO');
        const entry = {
          team: registeredTeam,
          answer: answer.trim(),
          correct,
          time
        };

        submissions[round].push(entry);

        ws.send(JSON.stringify({
          type: 'result',
          correct,
          answer: answer.trim(),
          round
        }));

        const adminMsg = JSON.stringify({
          type: 'new_submission',
          round,
          entry
        });

        adminClients.forEach(admin => {
          if (admin.readyState === 1) admin.send(adminMsg);
        });
      }

      if (msg.type === 'set_round') {
        currentRound = msg.round;

        const roundMsg = JSON.stringify({
          type: 'round',
          round: currentRound
        });

        teamClients.forEach(client => {
          if (client.readyState === 1) client.send(roundMsg);
        });

        const adminRoundMsg = JSON.stringify({
          type: 'round_changed',
          round: currentRound
        });

        adminClients.forEach(admin => {
          if (admin.readyState === 1) admin.send(adminRoundMsg);
        });
      }

      if (msg.type === 'update_answer') {
        answers[msg.round] = msg.answer.trim();

        const updateMsg = JSON.stringify({
          type: 'answers_updated',
          answers
        });

        adminClients.forEach(admin => {
          if (admin.readyState === 1) admin.send(updateMsg);
        });
      }
    } catch (err) {
      console.error('Feil ved prosessering av WS-melding:', err);
    }
  });

  ws.isAlive = true;

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('close', () => {
    adminClients.delete(ws);

    if (registeredTeam && teamClients.get(registeredTeam) === ws) {
      teamClients.delete(registeredTeam);
    }
  });
});

setInterval(() => {
  wss.clients.forEach(ws => {
    if (!ws.isAlive) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, 25000);
