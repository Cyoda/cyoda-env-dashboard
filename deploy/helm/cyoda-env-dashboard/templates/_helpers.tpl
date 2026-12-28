{{/*
Expand the name of the chart.
*/}}
{{- define "cyoda-env-dashboard.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Create a default fully qualified app name.
*/}}
{{- define "cyoda-env-dashboard.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{/*
Chart-name label (for chart-version tracking).
*/}}
{{- define "cyoda-env-dashboard.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Common labels applied to every rendered resource.
*/}}
{{- define "cyoda-env-dashboard.labels" -}}
helm.sh/chart: {{ include "cyoda-env-dashboard.chart" . }}
{{ include "cyoda-env-dashboard.selectorLabels" . }}
{{- if .Chart.AppVersion }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
{{- end }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{/*
Selector labels (stable across upgrades).
*/}}
{{- define "cyoda-env-dashboard.selectorLabels" -}}
app.kubernetes.io/name: {{ include "cyoda-env-dashboard.name" . | quote }}
app.kubernetes.io/instance: {{ .Release.Name | quote }}
{{- end }}

{{/*
ServiceAccount name. Without one of its own, the pod uses that of the namespace.
*/}}
{{- define "cyoda-env-dashboard.serviceAccountName" -}}
{{- if .Values.serviceAccount.create }}
{{- default (include "cyoda-env-dashboard.fullname" .) .Values.serviceAccount.name }}
{{- else }}
{{- default "default" .Values.serviceAccount.name }}
{{- end }}
{{- end }}

{{/*
Image reference: falls back to .Chart.AppVersion if image.tag is unset.
*/}}
{{- define "cyoda-env-dashboard.image" -}}
{{- $tag := default .Chart.AppVersion .Values.image.tag -}}
{{- printf "%s:%s" .Values.image.repository $tag -}}
{{- end }}

{{/*
The host of publicUrl, without the port. Routes take lower case and names only.
*/}}
{{- define "cyoda-env-dashboard.publicHost" -}}
{{- $host := (urlParse .Values.publicUrl).hostname | lower -}}
{{- if regexMatch "^[0-9.]+$" $host -}}
{{- fail "publicUrl has an IP address, which cannot be the host of a route. Set gateway.hostnames or ingress.host, or switch the routing off." -}}
{{- end -}}
{{- $host -}}
{{- end }}

{{/*
The host of the Ingress.
*/}}
{{- define "cyoda-env-dashboard.ingressHost" -}}
{{- if .Values.ingress.host -}}
{{- .Values.ingress.host -}}
{{- else -}}
{{- include "cyoda-env-dashboard.publicHost" . -}}
{{- end -}}
{{- end }}

{{/*
What the "restricted" Pod Security Standard asks of a pod and of a container.
The user is that of the image. The files of the secrets belong to its group.
*/}}
{{- define "cyoda-env-dashboard.podSecurityContext" -}}
runAsNonRoot: true
runAsUser: 65532
runAsGroup: 65532
fsGroup: 65532
seccompProfile:
  type: RuntimeDefault
{{- end }}

{{- define "cyoda-env-dashboard.containerSecurityContext" -}}
readOnlyRootFilesystem: true
allowPrivilegeEscalation: false
capabilities:
  drop: [ALL]
{{- end }}
