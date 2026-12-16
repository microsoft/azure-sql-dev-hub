// Compile locally with bicep build. Scope a future deployment to a new
// platform resource group. No repository, workflow, secret or role assignment.
targetScope = 'resourceGroup'

@description('A unique lowercase site prefix for this installation. Use letters, digits and hyphens only.')
@minLength(2)
@maxLength(30)
param prefix string

@description('An Azure region supported by Static Web Apps for the selected plan.')
@minLength(1)
param location string

@description('Select the reviewed Static Web Apps SKU explicitly for both sites.')
@allowed([
  'Free'
  'Standard'
])
param skuName string

var roles = [
  'workspace'
  'preview'
]

resource sites 'Microsoft.Web/staticSites@2025-03-01' = [for role in roles: {
  name: '${prefix}-${role}'
  location: location
  sku: {
    name: skuName
    tier: skuName
  }
  tags: {
    component: 'sql-app-workspace'
    surface: role
  }
  properties: {
    stagingEnvironmentPolicy: 'Disabled'
    buildProperties: {
      skipGithubActionWorkflowGeneration: true
    }
  }
}]

// Only public origins are returned. The API belongs to the workspace site.
output workspaceOrigin string = 'https://${sites[0].properties.defaultHostname}'
output previewOrigin string = 'https://${sites[1].properties.defaultHostname}'
