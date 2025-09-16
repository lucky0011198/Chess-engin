import express from "express";
import { spawn } from "child_process";

const app = express();
app.use(express.json());

// Configuration
const ENGINE_PATH = "./stockfish"; // Change to ./stockfish.exe on Windows
const PORT = process.env.PORT  || 3000;
const DEFAULT_DEPTH = 10;

// Global variables
let stockfishProcess = null;
let pendingMoveRequest = null;

/**
 * Initialize Stockfish engine process
 */
function initializeStockfish() {
  stockfishProcess = spawn(ENGINE_PATH, []);
  
  // Handle engine output
  stockfishProcess.stdout.on("data", handleEngineOutput);
  
  // Handle errors
  stockfishProcess.stderr.on("data", (data) => {
    console.error("Stockfish error:", data.toString());
  });
  
  // Initialize UCI protocol
  sendEngineCommand("uci");
  
  console.log("✅ Stockfish engine initialized");
}

/**
 * Process output from Stockfish engine
 */
function handleEngineOutput(data) {
  const lines = data.toString().trim().split("\n");
  
  for (const line of lines) {
    console.log("Engine:", line); // Optional: remove in production
    
    if (line.startsWith("bestmove") && pendingMoveRequest) {
      const moveResult = parseBestMoveResponse(line);
      pendingMoveRequest.resolve(moveResult);
      pendingMoveRequest = null;
    }
  }
}

/**
 * Parse bestmove response from engine
 */
function parseBestMoveResponse(line) {
  const tokens = line.split(" ");
  return {
    bestMove: tokens[1],
    ponderMove: tokens[3] || null,
    fullResponse: line
  };
}

/**
 * Send command to Stockfish engine
 */
function sendEngineCommand(command) {
  if (!stockfishProcess) {
    throw new Error("Stockfish engine not initialized");
  }
  
  console.log("Sending:", command); // Optional: remove in production
  stockfishProcess.stdin.write(command + "\n");
}

/**
 * Get best move for a given position
 */
async function getBestMove(fen, depth = DEFAULT_DEPTH) {
  return new Promise((resolve, reject) => {
    // Store the resolver for the pending request
    pendingMoveRequest = { resolve, reject };
    
    try {
      // Prepare engine for new game
      sendEngineCommand("isready");
      sendEngineCommand("ucinewgame");
      
      // Set position and calculate
      sendEngineCommand(`position fen ${fen}`);
      sendEngineCommand(`go depth ${depth}`);
      
      // Set timeout to prevent hanging requests
      setTimeout(() => {
        if (pendingMoveRequest) {
          pendingMoveRequest.reject(new Error("Engine timeout"));
          pendingMoveRequest = null;
        }
      }, 30000); // 30 second timeout
      
    } catch (error) {
      pendingMoveRequest = null;
      reject(error);
    }
  });
}

// Routes
app.post("/bestmove", async (req, res) => {
  const { fen, depth } = req.body;
  
  // Validate input
  if (!fen) {
    return res.status(400).json({ 
      error: "FEN position is required",
      example: { fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1" }
    });
  }
  
  try {
    const result = await getBestMove(fen, depth);
    res.json({
      success: true,
      ...result,
      position: fen,
      depth: depth || DEFAULT_DEPTH
    });
    
  } catch (error) {
    console.error("Error getting best move:", error.message);
    res.status(500).json({ 
      error: "Failed to get best move",
      details: error.message 
    });
  }
});

// Health check endpoint
app.get("/health", (req, res) => {
  res.json({ 
    status: "running",
    engine: stockfishProcess ? "connected" : "disconnected"
  });
});

// Graceful shutdown
process.on("SIGINT", () => {
  console.log("\n🔄 Shutting down gracefully...");
  if (stockfishProcess) {
    sendEngineCommand("quit");
    stockfishProcess.kill();
  }
  process.exit(0);
});

// Start server
app.listen(PORT, () => {
  console.log(`✅ Chess API server running at http://localhost:${PORT}`);
  initializeStockfish();
});
