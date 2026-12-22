"use client";

import { useMemo, useCallback, useEffect, useRef, useState } from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  MiniMap,
  Controls,
  Background,
  applyNodeChanges,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeMouseHandler,
  type Viewport,
  type OnNodeDrag,
  type OnNodesChange,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

import type { WorkflowEditorStore } from "@/features/test-workflow-editor/model/use-workflow-editor-store";
import type { PaletteOperation } from "@/widgets/test-workflow-canvas/ui/endpoint-palette";
import { EndpointNode } from "@/widgets/test-workflow-canvas/ui/endpoint-node";
import {
  getPhaseBadgeClass,
  getPhaseConnectionError,
  workflowPhases,
} from "@/features/test-workflow-editor/model/workflow-phases";

function generateId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : Math.random().toString(36).substring(2, 15);
}

const nodeTypes = {
  endpoint: EndpointNode,
};

// Centers a freshly dropped node (min width 200px) under the cursor.
const DROP_OFFSET = { x: 100, y: 20 };
const DELETE_KEYS = ["Backspace", "Delete"];

type TestWorkflowCanvasProps = {
  readonly store: WorkflowEditorStore;
  readonly operations: readonly PaletteOperation[];
};

export function TestWorkflowCanvas(props: TestWorkflowCanvasProps) {
  return (
    <ReactFlowProvider>
      <WorkflowFlow {...props} />
    </ReactFlowProvider>
  );
}

function WorkflowFlow({ store, operations }: TestWorkflowCanvasProps) {
  const { state, dispatch } = store;
  const { screenToFlowPosition, fitView, setViewport } = useReactFlow();
  const { definition, selectedNodeId, selectedEdgeId, runStatus, workflowId } = state;
  const [connectionError, setConnectionError] = useState<string | null>(null);

  // React Flow nodes mapping
  const nodes = useMemo(() => {
    return definition.nodes.map((n) => ({
      id: n.id,
      type: "endpoint",
      position: n.position,
      selected: selectedNodeId === n.id,
      data: {
        label: n.label,
        method: n.method,
        path: n.path,
        operationId: n.operationId,
        phase: n.phase,
        status: runStatus?.steps.find((s) => s.nodeId === n.id)?.status,
        isStale: !operations.some((op) => op.operationId === n.operationId),
        isSelected: selectedNodeId === n.id,
      },
    }));
  }, [definition.nodes, runStatus, operations, selectedNodeId]);

  // React Flow owns positions while a drag is in progress; the store gets the result on drag stop.
  const [flowNodes, setFlowNodes] = useState<Node[]>(nodes);
  useEffect(() => {
    setFlowNodes((current) => {
      const previousById = new Map(current.map((node) => [node.id, node]));
      return nodes.map((node) => {
        const previous = previousById.get(node.id);
        if (!previous) return node;
        // Keep measured size and an in-flight drag position so store updates never make nodes jump.
        return { ...previous, ...node, position: previous.dragging ? previous.position : node.position };
      });
    });
  }, [nodes]);

  // Fit once per loaded workflow after its nodes are measured; never on later drops, so the view does not jump.
  const fittedWorkflowId = useRef<string | null | undefined>(undefined);
  const nodesMeasured = flowNodes.length === definition.nodes.length
    && flowNodes.every((node, index) => node.id === definition.nodes[index]?.id && node.measured?.width !== undefined);
  useEffect(() => {
    if (fittedWorkflowId.current === workflowId) return;
    if (definition.nodes.length > 0 && !nodesMeasured) return;
    fittedWorkflowId.current = workflowId;
    const saved = readSavedViewport(workflowId);
    if (saved !== null) void setViewport(saved);
    else if (definition.nodes.length > 0) void fitView({ maxZoom: 1, padding: 0.2 });
  }, [workflowId, definition.nodes.length, nodesMeasured, fitView, setViewport]);

  const onMoveEnd = useCallback((_event: unknown, viewport: Viewport) => {
    saveViewport(workflowId, viewport);
  }, [workflowId]);

  const onNodesChange: OnNodesChange = useCallback((changes) => {
    setFlowNodes((current) => applyNodeChanges(changes, current));
  }, []);

  // React Flow edges mapping
  const edges = useMemo(() => {
    return definition.edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      selected: selectedEdgeId === e.id,
      animated: runStatus?.steps.find((s) => s.nodeId === e.source)?.status === "succeeded",
      style: {
        stroke: selectedEdgeId === e.id ? "var(--color-signal-orange)" : "var(--color-chalk)",
        strokeWidth: selectedEdgeId === e.id ? 2.5 : 1.5,
      },
    }));
  }, [definition.edges, runStatus, selectedEdgeId]);

  // Handle drag over (React Flow drop zone check)
  const onDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }, []);

  // Handle drop node onto canvas
  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();

      const rawData = event.dataTransfer.getData("application/reactflow");
      if (!rawData) return;

      try {
        const droppedOperation: unknown = JSON.parse(rawData);
        if (
          typeof droppedOperation !== "object"
          || droppedOperation === null
          || !("operationId" in droppedOperation)
          || typeof droppedOperation.operationId !== "string"
        ) {
          setConnectionError("That endpoint could not be added. Drag it from the endpoint palette again.");
          return;
        }
        const op = operations.find((operation) => operation.operationId === droppedOperation.operationId);
        if (!op) {
          setConnectionError("That endpoint is no longer available. Refresh the workflow and try again.");
          return;
        }

        // Screen -> flow coordinates so drops land under the cursor at any zoom/pan.
        const dropPoint = screenToFlowPosition({ x: event.clientX, y: event.clientY });
        const position = { x: dropPoint.x - DROP_OFFSET.x, y: dropPoint.y - DROP_OFFSET.y };

        setConnectionError(null);
        dispatch({
          type: "ADD_NODE",
          node: {
            id: `node_${generateId()}`,
            type: "endpoint",
            operationId: op.operationId,
            method: op.method,
            path: op.path,
            label: op.summary || op.operationId,
            phase: "test",
            position,
            requestTemplate: {},
            exports: [],
            assertions: [
              { id: `assert_${generateId()}`, type: "status", operator: "equals", expected: 200 },
            ],
          },
        });
      } catch {
        setConnectionError("That endpoint could not be added. Drag it from the endpoint palette again.");
      }
    },
    [dispatch, operations, screenToFlowPosition],
  );

  // Commit final positions of every dragged node (multi-selection drags move several).
  const onNodeDragStop: OnNodeDrag = useCallback(
    (_event, _node, draggedNodes) => {
      const positions = new Map(draggedNodes.map((node) => [node.id, node.position]));
      const updatedNodes = definition.nodes.map((n) => {
        const position = positions.get(n.id);
        return position ? { ...n, position } : n;
      });
      dispatch({ type: "SET_NODES", nodes: updatedNodes });
    },
    [definition.nodes, dispatch],
  );

  // Handle connect edges (with cycle prevention)
  const onConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return;

      if (hasCycle(definition.edges, connection.source, connection.target)) {
        setConnectionError("That connection would create a cycle. Workflows must remain directed and acyclic.");
        return;
      }

      const phaseError = getPhaseConnectionError(definition.nodes, connection.source, connection.target);
      if (phaseError) {
        setConnectionError(phaseError);
        return;
      }

      setConnectionError(null);
      dispatch({
        type: "ADD_EDGE",
        edge: {
          id: `edge_${generateId()}`,
          source: connection.source,
          target: connection.target,
        },
      });
    },
    [definition.edges, definition.nodes, dispatch],
  );

  // Handle selection clicks
  const onNodeClick: NodeMouseHandler = useCallback(
    (_event, node) => {
      dispatch({ type: "SELECT_NODE", nodeId: node.id });
    },
    [dispatch],
  );

  const onEdgeClick = useCallback(
    (_event: React.MouseEvent, edge: Edge) => {
      dispatch({ type: "SELECT_EDGE", edgeId: edge.id });
    },
    [dispatch],
  );

  const onPaneClick = useCallback(() => {
    dispatch({ type: "DESELECT" });
  }, [dispatch]);

  // Edges delete support
  const onEdgesDelete = useCallback(
    (edgesToDelete: Edge[]) => {
      for (const e of edgesToDelete) {
        dispatch({ type: "REMOVE_EDGE", edgeId: e.id });
      }
    },
    [dispatch],
  );

  const onNodesDelete = useCallback(
    (nodesToDelete: Node[]) => {
      for (const n of nodesToDelete) {
        dispatch({ type: "REMOVE_NODE", nodeId: n.id });
      }
    },
    [dispatch],
  );

  return (
    <div
      onDragOver={onDragOver}
      onDrop={onDrop}
      className="w-full h-full relative"
    >
      <div className="pointer-events-none absolute left-3 top-3 z-10 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-1.5 rounded border border-chalk bg-paper/95 px-2 py-1.5" aria-label="Phase legend">
        <span className="text-[10px] font-semibold text-slate">Phase legend</span>
        {workflowPhases.map((phase) => (
          <span key={phase.value} className={`rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide ${getPhaseBadgeClass(phase.value)}`}>
            {phase.label}
          </span>
        ))}
      </div>
      {connectionError ? (
        <div role="alert" className="absolute bottom-3 left-1/2 z-10 w-[min(32rem,calc(100%-1.5rem))] -translate-x-1/2 rounded border border-sienna-bronze/40 bg-paper px-3 py-2 text-xs font-medium text-carbon">
          {connectionError}
        </div>
      ) : null}
      <ReactFlow
        nodes={flowNodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onNodesDelete={onNodesDelete}
        deleteKeyCode={DELETE_KEYS}
        connectionRadius={32}
        onNodeClick={onNodeClick}
        onEdgeClick={onEdgeClick}
        onPaneClick={onPaneClick}
        onNodeDragStop={onNodeDragStop}
        onMoveEnd={onMoveEnd}
        onConnect={onConnect}
        onEdgesDelete={onEdgesDelete}
      >
        <Background color="var(--color-chalk)" gap={16} />
        <Controls />
        <MiniMap />
      </ReactFlow>
    </div>
  );
}

function hasCycle(edges: readonly { readonly source: string; readonly target: string }[], source: string, target: string): boolean {
  if (source === target) return true;
  const visited = new Set<string>();
  const stack = [target];
  while (stack.length > 0) {
    const curr = stack.pop()!;
    if (curr === source) return true;
    if (visited.has(curr)) continue;
    visited.add(curr);
    const children = edges.filter((e) => e.source === curr).map((e) => e.target);
    for (const child of children) {
      stack.push(child);
    }
  }
  return false;
}

// shortcut: viewport is remembered per browser in localStorage, store it in the workflow definition if it must follow the user across devices.
function viewportKey(workflowId: string | null | undefined): string | null {
  return workflowId === null || workflowId === undefined ? null : `bumd:workflow-viewport:${workflowId}`;
}

function readSavedViewport(workflowId: string | null | undefined): Viewport | null {
  const key = viewportKey(workflowId);
  if (key === null) return null;
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(key) ?? "null");
    if (typeof value !== "object" || value === null) return null;
    const { x, y, zoom } = value as Record<string, unknown>;
    return typeof x === "number" && typeof y === "number" && typeof zoom === "number" && Number.isFinite(x + y + zoom) && zoom > 0
      ? { x, y, zoom }
      : null;
  } catch {
    return null;
  }
}

function saveViewport(workflowId: string | null | undefined, viewport: Viewport): void {
  const key = viewportKey(workflowId);
  if (key === null) return;
  try {
    window.localStorage.setItem(key, JSON.stringify({ x: viewport.x, y: viewport.y, zoom: viewport.zoom }));
  } catch {
    // Storage full or disabled: the canvas still works, it just will not remember the view.
  }
}
