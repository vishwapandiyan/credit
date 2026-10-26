import { useState } from 'react';
import { ChevronRight, Database, Calculator, FileCheck, Info, X } from 'lucide-react';

interface Evidence {
  type: 'metric' | 'field' | 'calculation';
  title: string;
  value?: string;
  formula?: string;
  sources?: string[];
  inputs?: Record<string, any>;
  status?: string;
  reason?: string;
}

interface CAMBlock {
  id: string;
  text: string;
  lineNumber: number;
  evidence?: Evidence[];
  category: string;
}

interface ExplainableCAMProps {
  markdown: string;
  caseData: any;
}

export default function ExplainableCAM({ markdown, caseData }: ExplainableCAMProps) {
  const [selectedBlock, setSelectedBlock] = useState<CAMBlock | null>(null);
  const [showEvidence, setShowEvidence] = useState(true);

  // Parse markdown into clickable blocks
  const parseCAMBlocks = (md: string): CAMBlock[] => {
    if (!md) return [];
    
    const lines = md.split('\n');
    const blocks: CAMBlock[] = [];
    let currentCategory = 'facility';
    let lineNumber = 0;

    for (const line of lines) {
      lineNumber++;
      
      if (!line.trim()) continue;
      
      // Update category from headers
      if (line.startsWith('#')) {
        const headerText = line.toLowerCase();
        if (headerText.includes('financial')) currentCategory = 'financial';
        else if (headerText.includes('reconciliation')) currentCategory = 'reconciliation';
        else if (headerText.includes('cash')) currentCategory = 'cashflow';
        else if (headerText.includes('policy')) currentCategory = 'policy';
        continue;
      }

      // Only process lines starting with "- "
      if (!line.trim().startsWith('-')) continue;

      const evidence: Evidence[] = [];
      
      // Extract formula reference
      const formulaMatch = line.match(/Formula `([^`]+)`/);
      if (formulaMatch && caseData?.financial?.metrics) {
        const formulaId = formulaMatch[1];
        const metric = caseData.financial.metrics.find((m: any) => m.formula_id === formulaId);
        
        if (metric) {
          evidence.push({
            type: 'metric',
            title: metric.display_name || metric.formula_id,
            value: metric.value,
            formula: metric.formula_id,
            sources: metric.input_source_refs || [],
            inputs: metric.inputs,
            status: metric.status,
            reason: metric.reason
          });
        }
      }

      // Extract policy check
      const policyMatch = line.match(/(\w+): (\w+) \(observed ([^,]+), threshold ([^)]+)\)/);
      if (policyMatch && caseData?.policy_result?.checks) {
        const [, ruleId, status, observed, threshold] = policyMatch;
        const check = caseData.policy_result.checks.find((c: any) => c.rule_id === ruleId);
        
        if (check) {
          evidence.push({
            type: 'calculation',
            title: check.description,
            value: `${observed} (threshold: ${threshold})`,
            formula: check.formula_id,
            status: status,
            reason: check.explanation
          });
        }
      }

      blocks.push({
        id: `block-${lineNumber}`,
        text: line.replace(/^-\s*/, ''),
        lineNumber,
        evidence: evidence.length > 0 ? evidence : undefined,
        category: currentCategory
      });
    }

    return blocks;
  };

  const blocks = parseCAMBlocks(markdown);
  const blocksWithEvidence = blocks.filter(b => b.evidence && b.evidence.length > 0);

  const getCategoryColor = (category: string) => {
    switch (category) {
      case 'financial': return 'border-l-blue-500';
      case 'reconciliation': return 'border-l-purple-500';
      case 'cashflow': return 'border-l-green-500';
      case 'policy': return 'border-l-orange-500';
      default: return 'border-l-gray-300';
    }
  };

  return (
    <div className="flex gap-4 h-full min-h-[600px]">
      {/* Main CAM Document */}
      <div className="flex-1 overflow-y-auto">
        <div className="bg-white rounded-lg shadow-sm border border-gray-200">
          {/* Header */}
          <div className="p-4 border-b border-gray-200 bg-gray-50">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold text-gray-900">Credit Appraisal Memo</h2>
                <p className="text-sm text-gray-600">Click highlighted statements to see evidence</p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs px-2 py-1 rounded bg-blue-100 text-blue-700 font-medium">
                  {blocksWithEvidence.length} Explainable
                </span>
                <button
                  onClick={() => setShowEvidence(!showEvidence)}
                  className="text-xs px-3 py-1 rounded bg-blue-600 text-white hover:bg-blue-700"
                >
                  {showEvidence ? 'Hide' : 'Show'} Evidence
                </button>
              </div>
            </div>
          </div>

          {/* Content */}
          <div className="p-6 space-y-2">
            {blocks.length === 0 ? (
              <div className="text-center py-12 text-gray-500">
                <Info className="w-12 h-12 mx-auto mb-3 opacity-30" />
                <p>No CAM content available</p>
              </div>
            ) : (
              blocks.map((block) => {
                const hasEvidence = block.evidence && block.evidence.length > 0;
                const isSelected = selectedBlock?.id === block.id;

                return (
                  <div
                    key={block.id}
                    className={`
                      pl-4 py-2 border-l-4 transition-all
                      ${getCategoryColor(block.category)}
                      ${hasEvidence ? 'cursor-pointer hover:bg-blue-50' : ''}
                      ${isSelected ? 'bg-blue-100 shadow-sm' : ''}
                    `}
                    onClick={() => hasEvidence && setSelectedBlock(isSelected ? null : block)}
                  >
                    <div className="flex items-start gap-2">
                      {hasEvidence && (
                        <ChevronRight className={`w-4 h-4 mt-0.5 text-blue-600 transition-transform ${isSelected ? 'rotate-90' : ''}`} />
                      )}
                      <div className="flex-1">
                        <p className={`text-sm ${hasEvidence ? 'font-medium text-gray-900' : 'text-gray-700'}`}>
                          {block.text}
                        </p>
                        {hasEvidence && (
                          <div className="flex items-center gap-2 mt-1">
                            <span className="text-xs text-gray-500 flex items-center gap-1">
                              <Database className="w-3 h-3" />
                              {block.evidence!.length} evidence
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Evidence Panel */}
      {showEvidence && (
        <div className="w-96 overflow-y-auto">
          <div className="bg-white rounded-lg shadow-sm border border-gray-200 sticky top-0">
            <div className="p-4 border-b border-gray-200 bg-gray-50 flex items-center justify-between">
              <h3 className="font-semibold flex items-center gap-2 text-gray-900">
                <Info className="w-4 h-4" />
                Evidence & Explainability
              </h3>
              <button onClick={() => setShowEvidence(false)} className="text-gray-400 hover:text-gray-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4">
              {!selectedBlock ? (
                <div className="text-center py-8 text-gray-500">
                  <Info className="w-12 h-12 mx-auto mb-3 opacity-20" />
                  <p className="text-sm">Click any highlighted statement</p>
                  <p className="text-xs mt-1">to see evidence and calculations</p>
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Selected Statement */}
                  <div className="p-3 rounded-lg bg-blue-50 border border-blue-200">
                    <div className="text-xs text-gray-600 mb-1">Selected:</div>
                    <div className="text-sm font-medium text-gray-900">{selectedBlock.text}</div>
                  </div>

                  {/* Evidence Items */}
                  {selectedBlock.evidence?.map((evidence, idx) => (
                    <div key={idx} className="p-3 rounded-lg border border-gray-200 bg-gray-50">
                      <div className="flex items-start gap-2 mb-2">
                        <div className="p-1.5 rounded bg-blue-100 text-blue-600">
                          {evidence.type === 'metric' ? <Calculator className="w-4 h-4" /> : <FileCheck className="w-4 h-4" />}
                        </div>
                        <div className="flex-1">
                          <div className="font-medium text-sm text-gray-900">{evidence.title}</div>
                          <div className="text-xs text-gray-500 capitalize">{evidence.type}</div>
                        </div>
                      </div>

                      {evidence.value && (
                        <div className="mt-2">
                          <div className="text-xs text-gray-600">Value:</div>
                          <div className="text-sm font-mono font-medium text-gray-900">{evidence.value}</div>
                        </div>
                      )}

                      {evidence.formula && (
                        <div className="mt-2">
                          <div className="text-xs text-gray-600">Formula:</div>
                          <div className="text-xs font-mono bg-white px-2 py-1 rounded border border-gray-200">{evidence.formula}</div>
                        </div>
                      )}

                      {evidence.inputs && Object.keys(evidence.inputs).length > 0 && (
                        <div className="mt-2">
                          <div className="text-xs text-gray-600 mb-1">Inputs:</div>
                          <div className="space-y-1">
                            {Object.entries(evidence.inputs).map(([key, value]) => (
                              <div key={key} className="flex justify-between text-xs bg-white px-2 py-1 rounded border border-gray-200">
                                <span className="text-gray-600">{key}:</span>
                                <span className="font-mono font-medium text-gray-900">{String(value)}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {evidence.status && (
                        <div className="mt-2">
                          <span className={`text-xs px-2 py-1 rounded font-medium ${
                            evidence.status === 'verified' 
                              ? 'bg-green-100 text-green-700'
                              : evidence.status === 'provisional'
                              ? 'bg-yellow-100 text-yellow-700'
                              : 'bg-red-100 text-red-700'
                          }`}>
                            {evidence.status}
                          </span>
                          {evidence.reason && (
                            <div className="text-xs text-gray-600 mt-1">{evidence.reason}</div>
                          )}
                        </div>
                      )}

                      {evidence.sources && evidence.sources.length > 0 && (
                        <div className="mt-2">
                          <div className="text-xs text-gray-600 mb-1">Sources:</div>
                          <div className="space-y-1">
                            {evidence.sources.map((sourceId, sidx) => (
                              <div key={sidx} className="text-xs bg-white px-2 py-1 rounded border border-gray-200 font-mono">
                                {sourceId}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
