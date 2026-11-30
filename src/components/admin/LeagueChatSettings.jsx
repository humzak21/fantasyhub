import { useState } from 'react';
import { AlertCircle, MessagesSquare } from 'lucide-react';

import { Alert, AlertDescription } from '../ui/alert';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Label } from '../ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { useLeagueChatSettings, useSetClaudeModel } from '../../../hooks/queries/index.js';
import { CLAUDE_MODELS, DEFAULT_CLAUDE_MODEL } from '../../../services/leagueChatModels.js';

/**
 * Which Claude model answers Ask og jits, for everybody. A member picks Claude
 * or Gemma in the chat window; when they pick Claude, this is the model.
 *
 * The `isAdmin` gate on the settings page is the affordance;
 * `league_chat_settings` is `is_admin()`-write, and the edge function reads it
 * on every question, so a change applies to the next one asked.
 */
const LeagueChatSettings = () => {
  const { data: settings, isLoading } = useLeagueChatSettings();
  const setModel = useSetClaudeModel();
  const [error, setError] = useState(null);

  const current = settings?.claudeModel ?? DEFAULT_CLAUDE_MODEL;
  const note = CLAUDE_MODELS.find((m) => m.id === current)?.note;

  const save = async (model) => {
    setError(null);
    try {
      await setModel.mutateAsync(model);
    } catch (err) {
      setError(err?.message || 'Could not change the model.');
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MessagesSquare className="h-5 w-5" />
          League chat
        </CardTitle>
        <CardDescription>
          Ask og jits answers with Claude unless a member switches their chat to Gemma. The model you pick here is
          the Claude model for everyone, from their next question.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-5">
        {error && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
          <div className="min-w-0 space-y-1">
            <Label htmlFor="league-chat-claude-model">Claude model</Label>
            <p className="text-xs text-muted-foreground">
              {note ?? 'The model the chat asks.'} Each question runs up to 10 queries, so a stronger model costs
              more per question.
            </p>
          </div>
          <Select value={current} disabled={isLoading || setModel.isPending} onValueChange={save}>
            <SelectTrigger id="league-chat-claude-model" className="w-full shrink-0 sm:w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CLAUDE_MODELS.map((model) => (
                <SelectItem key={model.id} value={model.id}>
                  {model.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </CardContent>
    </Card>
  );
};

export default LeagueChatSettings;
